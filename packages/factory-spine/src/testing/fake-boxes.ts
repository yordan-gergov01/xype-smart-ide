import { setTimeout as sleep } from 'node:timers/promises';

import { BOX } from 'xype-config';

import {
  type Box,
  type BoxEnding,
  type Boxes,
  type BoxOrder,
  type BoxScript,
  type BoxServer,
} from '#spine/box/box.ts';
import { BoxError } from '#spine/errors.ts';
import type { BoxUse } from '#spine/run-facts.ts';

const DONE: BoxEnding = { exitCode: 0, timedOut: false, aborted: false, log: '', durationMs: 1 };

export interface FakeBoxesOptions {
  /** Why this machine can make no box; undefined when it can. */
  readonly missing?: string;
  /** How `install.sh` ends. */
  readonly installed?: Partial<BoxEnding>;
  /** What each box says it used. */
  readonly use?: BoxUse | 'fails';
  /** How a script ends; it never ends by itself for `slow`. */
  readonly play?: (script: BoxScript) => Partial<BoxEnding> | 'slow';
}

/** Boxes that hold nothing and run nothing: scripted endings, and what was asked of them. */
export class FakeBoxes implements Boxes {
  readonly orders: BoxOrder[] = [];
  readonly scripts: BoxScript[] = [];
  readonly swept: string[] = [];
  /** Boxes that were not closed. */
  left = 0;
  readonly #options: FakeBoxesOptions;

  constructor(options: FakeBoxesOptions = {}) {
    this.#options = options;
  }

  ready(): Promise<void> {
    const { missing } = this.#options;
    return missing === undefined ? Promise.resolve() : Promise.reject(new BoxError(missing));
  }

  async open(order: BoxOrder): Promise<Box> {
    await this.ready();
    this.orders.push(order);
    this.left += 1;
    const { installed, play } = this.#options;
    return {
      installed: { ...DONE, ...installed },
      server: (worktree): BoxServer => ({ command: process.execPath, args: ['server', worktree] }),
      script: async (script, signal): Promise<BoxEnding> => {
        this.scripts.push(script);
        const played = play?.(script) ?? {};
        if (played === 'slow') return endless(script.timeoutMs, signal);
        const ending = { ...DONE, ...played };
        return { ...ending, log: ending.log.slice(-BOX.maxLog) };
      },
      use: () => {
        const { use } = this.#options;
        return use === 'fails' ? Promise.reject(new Error('no answer')) : Promise.resolve(use);
      },
      close: (): Promise<void> => {
        this.left -= 1;
        return Promise.resolve();
      },
    };
  }

  sweep(label: string): Promise<void> {
    this.swept.push(label);
    return Promise.resolve();
  }
}

async function endless(timeoutMs: number, signal: AbortSignal): Promise<BoxEnding> {
  const ended = { exitCode: null, log: '', durationMs: timeoutMs };
  try {
    await sleep(timeoutMs, undefined, { signal });
  } catch {
    return { ...ended, timedOut: false, aborted: true };
  }
  return { ...ended, timedOut: true, aborted: false };
}
