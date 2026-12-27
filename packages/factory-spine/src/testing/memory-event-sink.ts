import type { EventSink, SinkResult, SinkTrouble } from '#spine/event-sink.ts';
import type { HubEvent } from '#spine/hub-events.ts';

/** An in-memory `EventSink`: stores each event once, or behaves as a test sets it. */
export class MemoryEventSink implements EventSink {
  readonly stored: HubEvent[] = [];
  /** How many events each `send` carried. */
  readonly sends: number[] = [];
  trouble: SinkTrouble | undefined;
  refuses: (event: HubEvent) => boolean = () => false;
  /** Awaited by every `send`, so a test can hold it open. */
  gate: Promise<void> = Promise.resolve();

  async send(events: readonly HubEvent[], signal: AbortSignal): Promise<SinkResult> {
    this.sends.push(events.length);
    const stopped = new Promise<void>((done) => {
      signal.addEventListener('abort', () => {
        done();
      });
    });
    await Promise.race([this.gate, stopped]);
    if (signal.aborted) return { outcome: 'later', trouble: 'unreachable' };
    if (this.trouble !== undefined) return { outcome: 'later', trouble: this.trouble };
    if (events.some(this.refuses)) return { outcome: 'refused' };
    for (const event of events) {
      if (!this.stored.some(({ event_id }) => event_id === event.event_id)) this.stored.push(event);
    }
    return { outcome: 'stored' };
  }

  check(signal: AbortSignal): Promise<SinkTrouble | undefined> {
    return Promise.resolve(signal.aborted ? 'unreachable' : this.trouble);
  }
}
