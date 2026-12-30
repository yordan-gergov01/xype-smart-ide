import { DASHBOARD } from 'xype-config';

import {
  readBoard,
  readCycleTime,
  readEvaluation,
  readEventType,
  readSpending,
  readTokens,
  type TokenPair,
} from './answers.ts';
import {
  HubBusyError,
  HubError,
  HubUnavailableError,
  InvalidAnswerError,
  SignedOutError,
  SignInRefusedError,
} from './errors.ts';
import { streamMessages } from './event-stream.ts';
import type {
  Board,
  Credentials,
  CycleTime,
  Evaluation,
  Hub,
  LiveItem,
  Period,
  Spending,
} from './hub.ts';
import { TokenSession } from './token-session.ts';

/** What `HttpHub` needs of `fetch`; the extension brings one that trusts a local hub's CA. */
export type HubFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface HttpHubOptions {
  readonly fetch?: HubFetch;
  readonly silenceMs?: number;
  readonly answerWithinMs?: number;
}

/** The hub over HTTPS (docs/interfaces.md). Tokens never leave this object. */
export class HttpHub implements Hub {
  readonly #baseUrl: string;
  readonly #fetch: HubFetch;
  readonly #silenceMs: number;
  readonly #answerWithinMs: number;
  readonly #session = new TokenSession((refreshToken) =>
    this.#tokens('auth/refresh', { refresh_token: refreshToken }, SignedOutError),
  );

  /** `baseUrl` ends with a slash: `https://host/api/v1/`. */
  constructor(baseUrl: string, options: HttpHubOptions = {}) {
    this.#baseUrl = baseUrl;
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#silenceMs = options.silenceMs ?? DASHBOARD.silenceMs;
    this.#answerWithinMs = options.answerWithinMs ?? DASHBOARD.answerMs;
  }

  async signIn({ clientId, clientSecret }: Credentials): Promise<void> {
    const body = { client_id: clientId, client_secret: clientSecret };
    await this.#session.start(() => this.#tokens('auth/token', body, SignInRefusedError));
  }

  signOut(): void {
    this.#session.end();
  }

  signedIn(): boolean {
    return this.#session.open;
  }

  onSession(listener: () => void): () => void {
    return this.#session.onChange(listener);
  }

  board(signal: AbortSignal): Promise<Board> {
    return this.#read('board', signal, readBoard);
  }

  spending(period: Period, signal: AbortSignal): Promise<Spending> {
    return this.#read(`spending?${periodQuery(period)}`, signal, readSpending);
  }

  cycleTime(period: Period, signal: AbortSignal): Promise<CycleTime> {
    return this.#read(`cycle-time?${periodQuery(period)}`, signal, readCycleTime);
  }

  evaluation(period: Period, signal: AbortSignal): Promise<Evaluation> {
    return this.#read(`evaluation?${periodQuery(period)}`, signal, readEvaluation);
  }

  async *follow(signal: AbortSignal): AsyncGenerator<LiveItem> {
    const body = await this.#authorized('stream', signal, (response) =>
      Promise.resolve(response.body),
    );
    if (body === null) throw new InvalidAnswerError('stream');
    try {
      for await (const { event, data } of streamMessages(body, this.#silenceMs)) {
        const item = liveItem(event, data);
        if (item !== undefined) yield item;
      }
    } catch (error) {
      throw failure(error, signal);
    }
  }

  #read<T>(path: string, signal: AbortSignal, read: (value: unknown) => T): Promise<T> {
    return this.#authorized(path, signal, async (response) => read(await json(response)));
  }

  /** Sends the access token; when the hub refuses it, once more with a renewed one. */
  async #authorized<T>(
    path: string,
    signal: AbortSignal,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const attempt = (token: string) =>
      this.#send(path, { headers: { authorization: `Bearer ${token}` }, signal }, read);
    const token = await this.#session.accessToken();
    signal.throwIfAborted();
    try {
      return await attempt(token);
    } catch (error) {
      if (!(error instanceof SignedOutError)) throw error;
    }
    const renewed = await this.#session.accessToken(token);
    signal.throwIfAborted();
    try {
      return await attempt(renewed);
    } catch (error) {
      // A token this fresh is refused only when the hub no longer knows the person.
      if (error instanceof SignedOutError) this.#session.endWith(renewed);
      throw error;
    }
  }

  /** Not bound to any caller's signal: an abandoned renewal would lose the new token. */
  async #tokens(
    path: string,
    body: Readonly<Record<string, string>>,
    Refused: typeof SignedOutError | typeof SignInRefusedError,
  ): Promise<TokenPair> {
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    };
    try {
      return await this.#send(path, init, async (response) => readTokens(await json(response)));
    } catch (error) {
      if (error instanceof SignedOutError || error instanceof RefusedInputError) {
        throw new Refused('the hub refused the credentials');
      }
      throw error;
    }
  }

  async #send<T>(
    path: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const slow = new AbortController();
    const timer = setTimeout(() => {
      slow.abort();
    }, this.#answerWithinMs);
    const caller = init.signal ?? undefined;
    const signal = caller === undefined ? slow.signal : AbortSignal.any([caller, slow.signal]);
    try {
      const response = await this.#fetch(`${this.#baseUrl}${path}`, {
        ...init,
        signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      refuseErrors(response);
      return await read(response);
    } catch (error) {
      throw failure(error, caller);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** 422: the hub did not accept the request's shape. */
class RefusedInputError extends HubUnavailableError {
  override name = 'RefusedInputError';
}

function refuseErrors(response: Response): void {
  if (response.ok) return;
  // Nobody reads it, and an unread body keeps its connection.
  response.body?.cancel().catch(() => undefined);
  if (response.status === 401) throw new SignedOutError('the hub refused the token');
  if (response.status === 422) throw new RefusedInputError('the hub refused the request');
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after') ?? 1);
    throw new HubBusyError(
      Number.isFinite(seconds)
        ? 1000 * Math.min(DASHBOARD.maxRetryAfterSeconds, Math.max(1, seconds))
        : 1000,
    );
  }
  throw new HubUnavailableError(`the hub answered ${String(response.status)}`);
}

/** Our own errors pass; an abort by the caller keeps its reason; the rest is the network. */
function failure(error: unknown, caller: AbortSignal | undefined): unknown {
  if (caller?.aborted === true) return caller.reason;
  return error instanceof HubError ? error : new HubUnavailableError('the hub cannot be reached');
}

async function json(response: Response): Promise<unknown> {
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    throw new InvalidAnswerError('json');
  }
}

function liveItem(event: string, data: string): LiveItem | undefined {
  if (event === 'ready') return 'ready';
  return event === 'job' ? readEventType(data) : undefined;
}

function periodQuery({ first, last }: Period): string {
  return new URLSearchParams({ from: first, to: last }).toString();
}
