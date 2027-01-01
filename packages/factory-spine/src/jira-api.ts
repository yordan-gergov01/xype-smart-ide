import { setTimeout as sleep } from 'node:timers/promises';

import { JIRA } from 'xype-config';

import { InboundSourceError, SourceBusyError } from '#spine/errors.ts';
import type { JiraPlace } from '#spine/factory-config.ts';
import { isRecord } from '#spine/fields.ts';

/** A person's own Atlassian account: the e-mail address and an API token, never a password. */
export interface JiraAccount {
  readonly email: string;
  readonly token: string;
}

export interface JiraOptions {
  readonly place: JiraPlace;
  readonly account: JiraAccount;
  /** Node's own `fetch`; a test passes a Jira of its own. */
  readonly fetch: typeof fetch;
  /** Waits before another try; a test does not. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
}

const CLOUD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const REFUSED: Readonly<Record<number, string>> = {
  400: 'did not understand the question',
  401: 'refused the sign-in: the token may have expired; connect Jira again',
  403: 'refused the sign-in, or this account may not see it',
  404: 'has no such project or ticket, or this account may not see it',
  429: 'asks to wait; try again in a few minutes',
};

/** The same numbers when something was to be written. */
const NOT_WRITTEN: Readonly<Record<number, string>> = {
  ...REFUSED,
  400: 'did not take it',
  401: 'does not let this account or token write here; a token needs the scope write:jira-work',
  403: 'does not let this account or token write here',
  404: 'has no such ticket, or this account or token may not write here',
  409: 'was changing the ticket at the same moment',
  413: 'finds it too large',
};

/** Seconds, as Atlassian sends them; anything else says nothing. */
function asksToWait(answer: Response): number {
  const seconds = answer.headers.get('retry-after') ?? '';
  return /^[0-9]{1,6}$/.test(seconds) ? Number(seconds) * 1000 : 0;
}

/** Only the status speaks: an answer of the server can hold a ticket's text. */
function refusal({ status, afterMs }: Asked, known = REFUSED): InboundSourceError {
  const why = known[status] ?? `answered with an error (${String(status)})`;
  const later = status === 429 || status === 409 || status >= 500;
  return later
    ? new SourceBusyError(`Jira ${why}`, afterMs)
    : new InboundSourceError(`Jira ${why}`);
}

/** The answer's text, read only up to the limit, whatever its headers claim. */
async function limited(answer: Response): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (answer.body === null) return '';
  for await (const part of answer.body as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > JIRA.maxAnswer) throw new InboundSourceError('Jira sent too long an answer');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

interface Asked {
  readonly status: number;
  readonly value: unknown;
  readonly afterMs: number;
}

interface Question {
  readonly method?: 'GET' | 'POST' | 'PUT';
  readonly body?: unknown;
  readonly signed?: boolean;
  /** What a write answers is not needed, and must not make it look failed. */
  readonly reads?: boolean;
}

const DONE: ReadonlySet<number> = new Set([200, 201, 204]);

/** A form brings a header of its own; Jira takes files only with a word against forgery. */
function contentOf(body: unknown): {
  readonly headers: Readonly<Record<string, string>>;
  readonly sent?: string | FormData;
} {
  if (body === undefined) return { headers: {} };
  if (body instanceof FormData) return { headers: { 'X-Atlassian-Token': 'no-check' }, sent: body };
  return { headers: { 'Content-Type': 'application/json' }, sent: JSON.stringify(body) };
}

/**
 * Talks to one Jira Cloud site as one person. `json` only asks; `send` writes, and only
 * `jira-board.ts` uses it. The token goes only to that site and to Atlassian's own gateway:
 * no redirect is followed.
 */
export class JiraApi {
  readonly #place: JiraPlace;
  readonly #sign: string;
  readonly #fetch: typeof fetch;
  readonly #wait: NonNullable<JiraOptions['wait']>;
  #base: Promise<string> | undefined;

  constructor({ place, account, fetch, wait }: JiraOptions) {
    this.#place = place;
    const both = `${account.email}:${account.token}`;
    this.#sign = `Basic ${Buffer.from(both, 'utf8').toString('base64')}`;
    this.#fetch = fetch;
    this.#wait = wait ?? ((ms, signal) => sleep(ms, undefined, { signal }));
  }

  /** `path` below `/rest/api/2`; with a `body`, a question by POST. */
  async json(path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
    const method = body === undefined ? 'GET' : 'POST';
    const asked = await this.#ask(`${await this.#baseUrl(signal)}${path}`, signal, {
      method,
      body,
    });
    if (asked.status !== 200) throw refusal(asked);
    return asked.value;
  }

  /**
   * Writes once. Its failure does not say that nothing was written: the answer may have been
   * lost. Whoever writes again looks first, inside `again`.
   */
  async send(
    method: 'POST' | 'PUT',
    path: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<void> {
    const question = { method, body, reads: false };
    const asked = await this.#ask(`${await this.#baseUrl(signal)}${path}`, signal, question);
    if (!DONE.has(asked.status)) throw refusal(asked, NOT_WRITTEN);
  }

  /** Does `work` whole again, a few times, while Jira is busy or out of reach. */
  async again<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof SourceBusyError) || signal.aborted) throw error;
        // Not all at the same moment, and never earlier than asked.
        const ms = Math.max(error.afterMs, JIRA.retryMs * 2 ** (attempt - 1) * (1 + Math.random()));
        if (attempt >= JIRA.tries || ms > JIRA.maxRetryMs) throw error;
        // Stopped while waiting: the reason to end is still Jira's.
        await this.#wait(ms, signal).catch(() => {
          throw error;
        });
      }
    }
  }

  async #baseUrl(signal: AbortSignal): Promise<string> {
    this.#base ??= this.#find(signal);
    try {
      return await this.#base;
    } catch (error) {
      // The next question looks again: the person may have been offline.
      this.#base = undefined;
      throw error;
    }
  }

  /** Whether the token has scopes: only such a token works at the gateway. */
  async hasScopes(): Promise<boolean> {
    return (await this.#base)?.startsWith(JIRA.gateway) === true;
  }

  /**
   * Where this token works: one with scopes only at the gateway, one without at the site.
   * Which of them a token is cannot be seen, so the project is asked for at both.
   */
  async #find(signal: AbortSignal): Promise<string> {
    const { site, project } = this.#place;
    const tenant = await this.#ask(`${site}/_edge/tenant_info`, signal, { signed: false });
    const id = isRecord(tenant.value) ? tenant.value.cloudId : undefined;
    if (tenant.status !== 200 && tenant.status !== 404) throw refusal(tenant);
    if (typeof id !== 'string' || !CLOUD_ID.test(id)) {
      throw new InboundSourceError('there is no Jira Cloud at this address');
    }
    const bases = [`${JIRA.gateway}/ex/jira/${id}`, site].map((base) => `${base}/rest/api/2`);
    const seen: Asked[] = [];
    for (const base of bases) {
      const asked = await this.#ask(`${base}/project/${project}`, signal);
      if (asked.status === 200) return base;
      seen.push(asked);
    }
    // With a token of one kind the other place answers 401, which says nothing.
    throw refusal(seen.find(({ status }) => status !== 401) ?? { ...tenant, status: 401 });
  }

  #request({ method = 'GET', body, signed = true }: Question): RequestInit {
    const { headers, sent } = contentOf(body);
    return {
      method,
      headers: {
        Accept: 'application/json',
        ...(signed && { Authorization: this.#sign }),
        ...headers,
      },
      ...(sent !== undefined && { body: sent }),
    };
  }

  async #ask(url: string, signal: AbortSignal, question: Question = {}): Promise<Asked> {
    const { reads = true } = question;
    try {
      const answer = await this.#fetch(url, {
        ...this.#request(question),
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(JIRA.timeoutMs)]),
      });
      if (answer.status !== 200 || !reads) {
        await answer.body?.cancel();
        return { status: answer.status, value: undefined, afterMs: asksToWait(answer) };
      }
      return { status: 200, value: JSON.parse(await limited(answer)), afterMs: 0 };
    } catch (error) {
      if (error instanceof InboundSourceError) throw error;
      if (error instanceof SyntaxError) {
        throw new InboundSourceError('Jira answered in an unknown form');
      }
      // The cause can name the address and what was sent.
      throw new SourceBusyError('Jira cannot be reached; check your internet connection');
    }
  }
}
