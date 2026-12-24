import { readFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';

import type { EventSink, SinkResult, SinkTrouble } from '#spine/event-sink.ts';
import { isRecord } from '#spine/fields.ts';
import type { HubEvent } from '#spine/hub-events.ts';
import type { HubSettings } from '#spine/hub-settings.ts';

const TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 64 * 1024;
/** A token this close to its end is replaced before it is used. */
const TOKEN_MARGIN_MS = 30_000;
const MAX_WAIT_SECONDS = 3600;

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfter: string | undefined;
}

const unreachable: SinkResult = { outcome: 'later', trouble: 'unreachable' };

/** The JSON of an answer; undefined for anything else, such as a proxy's page. */
async function bodyOf(message: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_ANSWER_BYTES) throw new Error('the answer is too long');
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

function tokenOf({ status, body }: Answer): Token | undefined {
  const { access_token: value, expires_in: seconds } = isRecord(body) ? body : {};
  if (status !== 200 || typeof value !== 'string' || !/^[\w.-]{1,4096}$/.test(value)) {
    return undefined;
  }
  const lifetime = typeof seconds === 'number' ? seconds * 1000 : 0;
  return { value, until: performance.now() + lifetime - TOKEN_MARGIN_MS };
}

/**
 * The hub's event API over HTTPS (ADR-0047). It signs in with the client credentials and
 * keeps the short-lived access token in memory only; the refresh token is not used. It
 * follows no redirect, which could carry the secret elsewhere, and repeats nothing the hub
 * says.
 */
export class HubEventSink implements EventSink {
  readonly #settings: HubSettings;
  readonly #timeoutMs: number;
  #token: Token | undefined;

  constructor(settings: HubSettings, { timeoutMs = TIMEOUT_MS } = {}) {
    this.#settings = settings;
    this.#timeoutMs = timeoutMs;
  }

  async check(signal: AbortSignal): Promise<SinkTrouble | undefined> {
    const signedIn = await this.#signIn(signal);
    return signedIn?.outcome === 'later' ? signedIn.trouble : undefined;
  }

  async send(events: readonly HubEvent[], signal: AbortSignal): Promise<SinkResult> {
    const known = this.#token;
    const failed = await this.#signIn(signal);
    if (failed !== undefined) return failed;
    const first = await this.#post(events, signal);
    if (first?.status !== 401) return this.#resultOf(first, events.length);
    // An older token may have ended early, for example after a change of the hub's keys.
    this.#token = undefined;
    if (known === undefined) return { outcome: 'later', trouble: 'sign-in' };
    const again = await this.#signIn(signal);
    return again ?? this.#resultOf(await this.#post(events, signal), events.length);
  }

  #post(events: readonly HubEvent[], signal: AbortSignal): Promise<Answer | undefined> {
    return this.#ask('/api/v1/events', { events }, signal);
  }

  #resultOf(answer: Answer | undefined, count: number): SinkResult {
    if (answer === undefined) return unreachable;
    const { status, body } = answer;
    if (status === 200) {
      // Anything else that answers 200 (a proxy's page) must not make events disappear.
      const { accepted, ignored } = isRecord(body) ? body : {};
      return Number(accepted) + Number(ignored) === count ? { outcome: 'stored' } : unreachable;
    }
    if (status === 413 || status === 422) return { outcome: 'refused' };
    if (status === 401) return { outcome: 'later', trouble: 'sign-in' };
    return this.#later(answer);
  }

  #later({ status, retryAfter }: Answer): SinkResult {
    if (status !== 429) return unreachable;
    const seconds = /^\d{1,6}$/.test(retryAfter ?? '') ? Number(retryAfter) : 1;
    return {
      outcome: 'later',
      trouble: 'busy',
      afterMs: Math.min(seconds, MAX_WAIT_SECONDS) * 1000,
    };
  }

  /** Makes sure there is a token; undefined when there is one. */
  async #signIn(signal: AbortSignal): Promise<SinkResult | undefined> {
    if (this.#token !== undefined && performance.now() < this.#token.until) return undefined;
    this.#token = undefined;
    const { clientId, clientSecret } = this.#settings;
    const answer = await this.#ask(
      '/api/v1/auth/token',
      { client_id: clientId, client_secret: clientSecret },
      signal,
    );
    if (answer === undefined) return unreachable;
    if (answer.status === 401 || answer.status === 422) {
      return { outcome: 'later', trouble: 'sign-in' };
    }
    this.#token = tokenOf(answer);
    return this.#token === undefined ? this.#later(answer) : undefined;
  }

  /** Undefined for every failure to get an answer; its reason stays here. */
  async #ask(path: string, body: unknown, signal: AbortSignal): Promise<Answer | undefined> {
    try {
      const { caFile } = this.#settings;
      const limit = AbortSignal.any([signal, AbortSignal.timeout(this.#timeoutMs)]);
      const ca = caFile === undefined ? undefined : await readFile(caFile, { signal: limit });
      return await this.#exchange(new URL(path, this.#settings.origin), {
        text: JSON.stringify(body),
        ca,
        signal: limit,
      });
    } catch {
      return undefined;
    }
  }

  #exchange(
    url: URL,
    { text, ca, signal }: { text: string; ca: Buffer | undefined; signal: AbortSignal },
  ): Promise<Answer> {
    const headers: Record<string, string | number> = {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(text),
    };
    if (this.#token !== undefined) headers.authorization = `Bearer ${this.#token.value}`;
    const options = { method: 'POST', headers, signal, agent: false } as const;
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
