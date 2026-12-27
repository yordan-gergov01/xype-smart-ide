import type { EventOutbox, WaitingEvent } from '#spine/event-outbox.ts';
import { MAX_BATCH, type EventSink, type SinkTrouble } from '#spine/event-sink.ts';
import type { HubEvent } from '#spine/hub-events.ts';

/** How long sending rests after the hub did not answer. */
const REST_MS = 30_000;

export interface HubSenderDeps {
  readonly outbox: EventOutbox;
  readonly sink: EventSink;
  /** Milliseconds that only grow; tests move them. */
  readonly ticks?: () => number;
}

export interface SyncResult {
  readonly sent: number;
  readonly refused: number;
  readonly waiting: number;
  readonly trouble: SinkTrouble | undefined;
}

/** Empties the outbox into the sink, one request at a time, in the background of a command. */
export class HubSender {
  readonly #outbox: EventOutbox;
  readonly #sink: EventSink;
  readonly #ticks: () => number;
  readonly #stop = new AbortController();
  /** Set while events may be waiting that no pass has looked at. */
  #more = false;
  #sending: Promise<void> | undefined;
  #restUntil = 0;
  #sent = 0;

  constructor({ outbox, sink, ticks }: HubSenderDeps) {
    this.#outbox = outbox;
    this.#sink = sink;
    this.#ticks = ticks ?? (() => performance.now());
  }

  /** Saves the event; it is on disk when this returns, and on its way to the hub. */
  async add(event: HubEvent): Promise<void> {
    await this.#outbox.add(event);
    this.#more = true;
    if (this.#ticks() >= this.#restUntil) this.#sending ??= this.#sendAll();
  }

  /**
   * Gives sending at most `ms` to end, whatever the sink does; what is left waits for a
   * later command.
   */
  async finish(ms: number): Promise<void> {
    if (this.#sending === undefined) return;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((done) => {
      timer = setTimeout(() => {
        this.#stop.abort();
        done();
      }, ms);
    });
    await Promise.race([this.#sending, late]);
    clearTimeout(timer);
  }

  /**
   * Sends everything that waits, now, for the person who asks (`xype-factory hub`). Events
   * the hub refused before are tried again: it may know them since it was updated.
   */
  async sync(signal: AbortSignal): Promise<SyncResult> {
    const trouble =
      (await this.#sink.check(signal)) ?? (await this.#pass(signal)) ?? (await this.#again(signal));
    const { waiting, refused } = await this.#outbox.counts();
    return { sent: this.#sent, refused, waiting, trouble };
  }

  /** After the others: each one the hub refuses again costs a request of its own. */
  async #again(signal: AbortSignal): Promise<SinkTrouble | undefined> {
    await this.#outbox.takeBack();
    return this.#pass(signal);
  }

  /** Events saved meanwhile are taken by another pass. */
  async #sendAll(): Promise<void> {
    try {
      while (this.#more && !this.#stop.signal.aborted) {
        this.#more = false;
        if ((await this.#pass(this.#stop.signal)) !== undefined) return;
      }
    } catch {
      // The outbox could not be read; its files stay for a later command.
      this.#restUntil = this.#ticks() + REST_MS;
    } finally {
      this.#sending = undefined;
    }
  }

  /** Sends until nothing waits, or returns why it stopped. */
  async #pass(signal: AbortSignal): Promise<SinkTrouble | undefined> {
    for (;;) {
      const batch = await this.#outbox.oldest(MAX_BATCH);
      if (batch.length === 0) return undefined;
      const trouble = await this.#deliver(batch, signal);
      if (trouble !== undefined) return trouble;
    }
  }

  async #deliver(
    batch: readonly WaitingEvent[],
    signal: AbortSignal,
  ): Promise<SinkTrouble | undefined> {
    const events = batch.map(({ event }) => event);
    const result = await this.#sink.send(events, signal);
    if (result.outcome === 'later') {
      // Wrong credentials stay wrong while this command runs, and failed sign-ins are counted.
      const rest = result.trouble === 'sign-in' ? Infinity : (result.afterMs ?? REST_MS);
      this.#restUntil = this.#ticks() + rest;
      return result.trouble;
    }
    const names = batch.map(({ name }) => name);
    if (result.outcome === 'stored') {
      await this.#outbox.remove(names);
      this.#sent += batch.length;
      return undefined;
    }
    if (batch.length === 1) {
      await this.#outbox.setAside(names);
      return undefined;
    }
    // One bad event must not hold the others back: each goes alone.
    for (const one of batch) {
      const trouble = await this.#deliver([one], signal);
      if (trouble !== undefined) return trouble;
    }
    return undefined;
  }
}
