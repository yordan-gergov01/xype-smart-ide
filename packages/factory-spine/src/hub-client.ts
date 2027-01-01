import { readFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';

import { HUB } from 'xype-config';

import type { SinkTrouble } from '#spine/event-sink.ts';
import { isRecord } from '#spine/fields.ts';
import type { HubSettings } from '#spine/hub-settings.ts';

export interface HubAnswer {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfter: string | undefined;
}

/** Why there is nothing to work with. */
export interface HubRefusal {
  readonly trouble: SinkTrouble;
  /** How long the hub asked to be left alone. */
  readonly afterMs?: number;
}

const UNREACHABLE: HubRefusal = { trouble: 'unreachable' };
const SIGN_IN: HubRefusal = { trouble: 'sign-in' };

/** What an answer means that is none of those the caller hoped for. */
export function refusalOf({ status, retryAfter }: HubAnswer): HubRefusal {
  if (status === 401) return SIGN_IN;
  if (status !== 429) return UNREACHABLE;
  const seconds = /^\d{1,6}$/.test(retryAfter ?? '') ? Number(retryAfter) : 1;
  return { trouble: 'busy', afterMs: Math.min(seconds, HUB.maxWaitSeconds) * 1000 };
}

/** The JSON of an answer; undefined for anything else, such as a proxy's page. */
async function bodyOf(message: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > HUB.maxAnswerBytes) throw new Error('the answer is too long');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return undefined;
  }
}

interface Token {
  readonly value: string;
  /** On the clock of `performance.now()`. */
  readonly until: number;
}

function tokenOf({ status, body }: HubAnswer): Token | undefined {
  const { access_token: value, expires_in: seconds } = isRecord(body) ? body : {};
  if (status !== 200 || typeof value !== 'string' || !/^[\w.-]{1,4096}$/.test(value)) {
    return undefined;
  }
  const lifetime = typeof seconds === 'number' ? seconds * 1000 : 0;
  return { value, until: performance.now() + lifetime - HUB.tokenMarginMs };
}

/** A sign-in on its way, for all who wait for it. */
interface SignIn {
  readonly token: Promise<Token | HubRefusal>;
  readonly stop: AbortController;
  waiting: number;
}

interface Question {
  readonly path: string;
  /** Undefined: only asks. */
  readonly body: unknown;
  readonly token?: Token;
}

interface Exchange {
  readonly text: string | undefined;
  readonly token: Token | undefined;
  readonly ca: Buffer | undefined;
  readonly signal: AbortSignal;
}

/**
 * The hub's API over HTTPS (ADR-0047). It signs in with the client credentials and keeps the
 * short-lived access token in memory only; the refresh token is not used. It follows no
 * redirect, which could carry the secret elsewhere, and repeats nothing the hub says.
 */
export class HubClient {
  readonly #settings: HubSettings;
  readonly #timeoutMs: number;
  #token: Token | undefined;
  #signing: SignIn | undefined;

  constructor(settings: HubSettings, { timeoutMs = HUB.timeoutMs } = {}) {
    this.#settings = settings;
    this.#timeoutMs = timeoutMs;
  }

  /** Whether the hub answers and knows the caller; undefined when all is well. */
  async check(signal: AbortSignal): Promise<SinkTrouble | undefined> {
    const token = await this.#signIn(signal);
    return 'trouble' in token ? token.trouble : undefined;
  }

  /**
   * Sends `body`, or only asks without one. Several may ask at once. Never throws for what
   * the other side does.
   */
  async request(path: string, body: unknown, signal: AbortSignal): Promise<HubAnswer | HubRefusal> {
    const known = this.#token;
    const token = await this.#signIn(signal);
    if ('trouble' in token) return token;
    const first = await this.#ask({ path, body, token }, signal);
    if (first?.status !== 401) return first ?? UNREACHABLE;
    // An older token may have ended early, for example after a change of the hub's keys.
    if (this.#token === token) this.#token = undefined;
    if (known !== token) return SIGN_IN;
    const next = await this.#signIn(signal);
    if ('trouble' in next) return next;
    return (await this.#ask({ path, body, token: next }, signal)) ?? UNREACHABLE;
  }

  /** A token, or why there is none. Whoever asks while another signs in waits for the same. */
  async #signIn(signal: AbortSignal): Promise<Token | HubRefusal> {
    if (signal.aborted) return UNREACHABLE;
    if (this.#token !== undefined && performance.now() < this.#token.until) return this.#token;
    const going = (this.#signing ??= this.#begin());
    going.waiting += 1;
    const waited = new AbortController();
    const given = new Promise<HubRefusal>((done) => {
      const give = (): void => {
        done(UNREACHABLE);
      };
      signal.addEventListener('abort', give, { once: true, signal: waited.signal });
    });
    try {
      return await Promise.race([going.token, given]);
    } finally {
      waited.abort();
      going.waiting -= 1;
      if (going.waiting === 0) {
        // Nobody is left: a request that still runs would only hold the program.
        this.#signing = undefined;
        going.stop.abort();
      }
    }
  }

  #begin(): SignIn {
    const stop = new AbortController();
    return { stop, waiting: 0, token: this.#newToken(stop.signal) };
  }

  async #newToken(signal: AbortSignal): Promise<Token | HubRefusal> {
    const { clientId, clientSecret } = this.#settings;
    const body = { client_id: clientId, client_secret: clientSecret };
    const answer = await this.#ask({ path: '/api/v1/auth/token', body }, signal);
    if (answer === undefined) return UNREACHABLE;
    if (answer.status === 422) return SIGN_IN;
    const token = tokenOf(answer);
    if (token === undefined) return refusalOf(answer);
    this.#token = token;
    return token;
  }

  /** Undefined for every failure to get an answer; its reason stays here. */
  async #ask({ path, body, token }: Question, signal: AbortSignal): Promise<HubAnswer | undefined> {
    try {
      const { caFile } = this.#settings;
      const limit = AbortSignal.any([signal, AbortSignal.timeout(this.#timeoutMs)]);
      const ca = caFile === undefined ? undefined : await readFile(caFile, { signal: limit });
      return await this.#exchange(new URL(path, this.#settings.origin), {
        text: body === undefined ? undefined : JSON.stringify(body),
        token,
        ca,
        signal: limit,
      });
    } catch {
      return undefined;
    }
  }

  #exchange(url: URL, { text, token, ca, signal }: Exchange): Promise<HubAnswer> {
    const headers: Record<string, string | number> = {};
    if (text !== undefined) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(text);
    }
    if (token !== undefined) headers.authorization = `Bearer ${token.value}`;
    const options = {
      method: text === undefined ? 'GET' : 'POST',
      headers,
      signal,
      agent: false,
    } as const;
    return new Promise((done, fail) => {
      const answer = (message: IncomingMessage): void => {
        const retryAfter = message.headers['retry-after'];
        bodyOf(message).then((body) => {
          done({ status: message.statusCode ?? 0, body, retryAfter });
        }, fail);
      };
      // `hubSettings` lets only HTTPS through; the tests' fake hub speaks plain HTTP. The
      // certificate is always checked, whatever NODE_TLS_REJECT_UNAUTHORIZED says.
      const tls = { rejectUnauthorized: true, ...(ca !== undefined && { ca }) };
      const sent =
        url.protocol === 'https:'
          ? httpsRequest(url, { ...options, ...tls }, answer)
          : httpRequest(url, options, answer);
      sent.once('error', fail);
      // After a 101 Node drops the request without an error, and nothing else would follow.
      sent.once('upgrade', (_message, socket) => {
        socket.destroy();
        fail(new Error('the hub changed the protocol'));
      });
      sent.end(text);
    });
  }
}
