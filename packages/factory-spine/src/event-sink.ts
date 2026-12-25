import type { HubEvent } from '#spine/hub-events.ts';

/** Why events have to wait: no answer or a broken one, too many requests, or no sign-in. */
export type SinkTrouble = 'unreachable' | 'busy' | 'sign-in';

export type SinkResult =
  /** The sink has every event of the batch, from now or from before. */
  | { readonly outcome: 'stored' }
  /** At least one event breaks the contract; the same batch would be refused again. */
  | { readonly outcome: 'refused' }
  | {
      readonly outcome: 'later';
      readonly trouble: SinkTrouble;
      /** How long the sink asked to be left alone. */
      readonly afterMs?: number;
    };

/** The most events one `send` may carry. */
export const MAX_BATCH = 100;

/**
 * Where the spine reports its jobs: the hub, or a fake (ADR-0045, ADR-0053). Repeating an
 * event is safe. Neither method throws for anything the other side does, and no result
 * carries the other side's words.
 */
export interface EventSink {
  /** 1 to `MAX_BATCH` events, all or nothing. */
  send(events: readonly HubEvent[], signal: AbortSignal): Promise<SinkResult>;
  /** Whether the sink answers and knows the caller; undefined when all is well. */
  check(signal: AbortSignal): Promise<SinkTrouble | undefined>;
}
