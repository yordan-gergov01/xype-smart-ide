import { DASHBOARD } from 'xype-config';

import { HubBusyError, HubError, HubUnavailableError } from '@/hub/errors.ts';

export interface QueryState<T> {
  /** The last good answer; it stays while a newer one is loading or failed. */
  readonly value: T | undefined;
  readonly error: HubError | undefined;
  readonly loading: boolean;
}

/**
 * One read of the hub, repeated when something changed. Changes that come together lead to
 * one read, reads never overlap, and `intervalMs` lies between their starts. A read the hub
 * could not answer is tried again by itself, waiting longer each time.
 */
export class LiveQuery<T> {
  readonly #read: (signal: AbortSignal) => Promise<T>;
  readonly #intervalMs: number;
  readonly #listeners = new Set<() => void>();
  #state: QueryState<T> = { value: undefined, error: undefined, loading: true };
  #notBefore = 0;
  #planned: { readonly at: number; readonly timer: ReturnType<typeof setTimeout> } | undefined;
  #failures = 0;
  #running: AbortController | undefined;
  #changed = false;

  constructor(read: (signal: AbortSignal) => Promise<T>, intervalMs: number) {
    this.#read = read;
    this.#intervalMs = intervalMs;
  }

  readonly state = (): QueryState<T> => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Something changed: read again as soon as the interval allows. */
  refresh(): void {
    if (this.#running !== undefined) this.#changed = true;
    else this.#plan(Math.max(Date.now(), this.#notBefore));
  }

  /** The person asked: read now. */
  readonly retry = (): void => {
    if (this.#running === undefined) this.#run();
  };

  /** Drops the running read and the planned one; `refresh` starts again. */
  stop(): void {
    this.#unplan();
    this.#running?.abort();
    this.#running = undefined;
    this.#changed = false;
    this.#notBefore = 0;
    this.#failures = 0;
  }

  /** The earliest of the planned reads wins. */
  #plan(at: number): void {
    if (this.#planned !== undefined && this.#planned.at <= at) return;
    this.#unplan();
    this.#planned = { at, timer: setTimeout(this.#run, Math.max(0, at - Date.now())) };
  }

  #unplan(): void {
    clearTimeout(this.#planned?.timer);
    this.#planned = undefined;
  }

  readonly #run = (): void => {
    this.#unplan();
    const running = new AbortController();
    this.#running = running;
    this.#notBefore = Date.now() + this.#intervalMs;
    this.#set({ ...this.#state, loading: true });
    this.#read(running.signal).then(
      (value) => {
        if (this.#running !== running) return;
        this.#failures = 0;
        this.#finish({ value, error: undefined, loading: false });
      },
      (error: unknown) => {
        if (this.#running !== running) return;
        const known = error instanceof HubError ? error : new HubError('the read failed');
        this.#tryAgain(known);
        this.#finish({ value: this.#state.value, error: known, loading: false });
      },
    );
  };

  #tryAgain(error: HubError): void {
    if (error instanceof HubBusyError) {
      this.#notBefore = Math.max(this.#notBefore, Date.now() + error.retryAfterMs);
    } else if (!(error instanceof HubUnavailableError)) {
      return;
    }
    this.#failures += 1;
    const wait = Math.min(DASHBOARD.maxWaitMs, DASHBOARD.askRetryMs * 2 ** this.#failures);
    this.#plan(Math.max(this.#notBefore, Date.now() + wait));
  }

  #finish(state: QueryState<T>): void {
    this.#running = undefined;
    this.#set(state);
    if (!this.#changed) return;
    this.#changed = false;
    this.refresh();
  }

  #set(state: QueryState<T>): void {
    this.#state = state;
    for (const listener of [...this.#listeners]) listener();
  }
}
