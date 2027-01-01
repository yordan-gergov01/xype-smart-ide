import type { EventSink, SinkResult, SinkTrouble } from '#spine/event-sink.ts';
import { isRecord } from '#spine/fields.ts';
import { refusalOf, type HubClient } from '#spine/hub-client.ts';
import type { HubEvent } from '#spine/hub-events.ts';

/** The hub's event API (ADR-0047). */
export class HubEventSink implements EventSink {
  readonly #client: HubClient;

  constructor(client: HubClient) {
    this.#client = client;
  }

  check(signal: AbortSignal): Promise<SinkTrouble | undefined> {
    return this.#client.check(signal);
  }

  async send(events: readonly HubEvent[], signal: AbortSignal): Promise<SinkResult> {
    const answer = await this.#client.request('/api/v1/events', { events }, signal);
    if ('trouble' in answer) return { outcome: 'later', ...answer };
    const { status, body } = answer;
    if (status === 413 || status === 422) return { outcome: 'refused' };
    if (status !== 200) return { outcome: 'later', ...refusalOf(answer) };
    // Anything else that answers 200 (a proxy's page) must not make events disappear.
    const { accepted, ignored } = isRecord(body) ? body : {};
    return Number(accepted) + Number(ignored) === events.length
      ? { outcome: 'stored' }
      : { outcome: 'later', trouble: 'unreachable' };
  }
}
