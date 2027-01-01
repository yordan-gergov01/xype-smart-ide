import { HUB } from 'xype-config';

import { isRecord } from '#spine/fields.ts';
import type { HubClient } from '#spine/hub-client.ts';
import type { TicketNews } from '#spine/ticket-news.ts';

/** One line of the answer; undefined for what was not asked about. */
function changeOf(value: unknown, asked: ReadonlySet<string>): [string, number] | undefined {
  const { key: ref, number } = isRecord(value) ? value : {};
  if (typeof ref !== 'string' || !asked.has(ref)) return undefined;
  return typeof number === 'number' && Number.isSafeInteger(number) ? [ref, number] : undefined;
}

/** The hub's `/tickets/changes`. Keys go in the address: the hub logs none. */
export class HubTicketNews implements TicketNews {
  readonly #client: HubClient;

  constructor(client: HubClient) {
    this.#client = client;
  }

  async latest(
    refs: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, number> | undefined> {
    const found = new Map<string, number>();
    for (let at = 0; at < refs.length; at += HUB.ticketsAsked) {
      const some = refs.slice(at, at + HUB.ticketsAsked);
      const words = new URLSearchParams(some.map((ref): [string, string] => ['key', ref]));
      const path = `/api/v1/tickets/changes?${words.toString()}`;
      const answer = await this.#client.request(path, undefined, signal);
      if ('trouble' in answer || answer.status !== 200) return undefined;
      const { changes } = isRecord(answer.body) ? answer.body : {};
      if (!Array.isArray(changes)) return undefined;
      const asked = new Set(some);
      for (const change of changes) {
        const one = changeOf(change, asked);
        if (one !== undefined) found.set(...one);
      }
    }
    return found;
  }
}
