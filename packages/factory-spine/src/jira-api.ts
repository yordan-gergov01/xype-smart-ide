import { JIRA } from 'xype-config';

import { InboundSourceError } from '#spine/errors.ts';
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
}

const CLOUD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const REFUSED: Readonly<Record<number, string>> = {
  400: 'did not understand the question',
  401: 'refused the sign-in: the token may have expired; connect Jira again',
  403: 'refused the sign-in, or this account may not see it',
  404: 'has no such project or ticket, or this account may not see it',
  429: 'asks to wait; try again in a few minutes',
};

/** Only the status speaks: an answer of the server can hold a ticket's text. */
function refusal(status: number): InboundSourceError {
  const why = REFUSED[status] ?? `answered with an error (${String(status)})`;
  return new InboundSourceError(`Jira ${why}`);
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
}

/**
 * Reads from one Jira Cloud site as one person. Nothing is ever written, and the token goes
 * only to that site and to Atlassian's own gateway: no redirect is followed.
 */
export class JiraApi {
  readonly #place: JiraPlace;
  readonly #sign: string;
  readonly #fetch: typeof fetch;
  #base: Promise<string> | undefined;

  constructor({ place, account, fetch }: JiraOptions) {
    this.#place = place;
    const both = `${account.email}:${account.token}`;
    this.#sign = `Basic ${Buffer.from(both, 'utf8').toString('base64')}`;
    this.#fetch = fetch;
  }

  /** `path` below `/rest/api/2`; with a `body`, a question by POST. */
  async json(path: string, signal: AbortSignal, body?: unknown): Promise<unknown> {
    this.#base ??= this.#find(signal);
    let base: string;
    try {
      base = await this.#base;
    } catch (error) {
      // The next question looks again: the person may have been offline.
      this.#base = undefined;
      throw error;
    }
    const { status, value } = await this.#ask(`${base}${path}`, signal, body);
    if (status !== 200) throw refusal(status);
    return value;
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
    const tenant = await this.#ask(`${site}/_edge/tenant_info`, signal, undefined, false);
    const id = isRecord(tenant.value) ? tenant.value.cloudId : undefined;
    if (tenant.status !== 200 && tenant.status !== 404) throw refusal(tenant.status);
    if (typeof id !== 'string' || !CLOUD_ID.test(id)) {
      throw new InboundSourceError('there is no Jira Cloud at this address');
    }
    const bases = [`${JIRA.gateway}/ex/jira/${id}`, site].map((base) => `${base}/rest/api/2`);
    const seen: number[] = [];
    for (const base of bases) {
      const { status } = await this.#ask(`${base}/project/${project}`, signal);
      if (status === 200) return base;
      seen.push(status);
    }
    // With a token of one kind the other place answers 401, which says nothing.
    throw refusal(seen.find((status) => status !== 401) ?? 401);
  }

  async #ask(url: string, signal: AbortSignal, body?: unknown, signed = true): Promise<Asked> {
    const asks = body !== undefined;
    const headers = {
      Accept: 'application/json',
      ...(signed && { Authorization: this.#sign }),
      ...(asks && { 'Content-Type': 'application/json' }),
    };
    try {
      const answer = await this.#fetch(url, {
        ...(asks ? { method: 'POST', body: JSON.stringify(body) } : { method: 'GET' }),
        headers,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(JIRA.timeoutMs)]),
      });
      if (answer.status !== 200) {
        await answer.body?.cancel();
        return { status: answer.status, value: undefined };
      }
      return { status: 200, value: JSON.parse(await limited(answer)) };
    } catch (error) {
      if (error instanceof InboundSourceError) throw error;
      if (error instanceof SyntaxError) {
        throw new InboundSourceError('Jira answered in an unknown form');
      }
      // The cause can name the address and what was sent.
      throw new InboundSourceError('Jira cannot be reached; check your internet connection');
    }
  }
}
