import { JOBS } from 'xype-config';

import { toolWord, type ToolCounts, type ToolWord } from '#spine/run-facts.ts';
import type { Busy, OnBusy, OnTool } from '#spine/runner.ts';

/** Why the spine itself stopped an agent. */
export type Halt = 'no-progress' | 'time';

const CHANGES: ReadonlySet<string> = new Set(['Edit', 'Write']);
/** The longest a timer can wait. */
const MAX_WAIT_MS = 2 ** 31 - 1;

/**
 * Watches one agent run from outside: stops it when it makes the same call again and again
 * with nothing new written in between, and when the job's working time is over. The agent has
 * no say in it.
 */
export class RunGuard {
  readonly #own = new AbortController();
  readonly #timer: NodeJS.Timeout;
  /** The run's signal: the person's stop, or the guard's. */
  readonly signal: AbortSignal;
  /** By the digest of the call; edits are kept apart, since the same one twice is nothing new. */
  readonly #calls = new Map<string, number>();
  readonly #changes = new Map<string, number>();
  readonly #used: Partial<Record<ToolWord, number>> = {};
  readonly #busy: Partial<Record<Busy, number>> = {};
  #tools = 0;
  #halt: Halt | undefined;

  constructor(person: AbortSignal, leftMs: number) {
    this.signal = AbortSignal.any([person, this.#own.signal]);
    this.#timer = setTimeout(
      () => {
        this.#stop('time');
      },
      Math.min(leftMs, MAX_WAIT_MS),
    ).unref();
  }

  get halt(): Halt | undefined {
    return this.#halt;
  }

  /** The calls it made, for a run that ends without saying how many turns it took. */
  get tools(): number {
    return this.#tools;
  }

  /** The same calls by tool. */
  get used(): ToolCounts {
    return this.#used;
  }

  /** Requests Claude Code had to make again, by why. */
  get busy(): Readonly<Partial<Record<Busy, number>>> {
    return this.#busy;
  }

  readonly onBusy: OnBusy = (why) => {
    this.#busy[why] = (this.#busy[why] ?? 0) + 1;
  };

  readonly onTool: OnTool = ({ tool, call }) => {
    this.#tools += 1;
    const word = toolWord(tool);
    if (word !== undefined) this.#used[word] = (this.#used[word] ?? 0) + 1;
    const changes = CHANGES.has(tool);
    if (changes && !this.#changes.has(call)) this.#calls.clear();
    const seen = changes ? this.#changes : this.#calls;
    const times = (seen.get(call) ?? 0) + 1;
    seen.set(call, times);
    if (times >= JOBS.sameCalls) this.#stop('no-progress');
  };

  /** The run is over; nothing may stop what comes after it. */
  close(): void {
    clearTimeout(this.#timer);
  }

  #stop(why: Halt): void {
    this.#halt ??= why;
    this.#own.abort();
  }
}
