import { PROGRAMS } from 'xype-config';

import type { FactoryWiring } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';

/** The first word of a command line the IDE's panel starts, which talks over a channel. */
export const PANEL_WORD = '--panel';
/** The only commands it starts so; decisions about a job have dialogs of their own. */
export const PANEL_COMMANDS: ReadonlySet<string> = new Set(['run', 'watch', 'check-preview']);

/** What the program tells the panel. */
export type FromProgram = { readonly say: string } | { readonly ask: string; readonly id: number };

/** What the panel tells the program. */
export type FromPanel = { readonly answer: boolean; readonly id: number } | { readonly stop: true };

/** The channel Node gives a program that was started with one: `process` itself. */
export interface Channel {
  readonly connected?: boolean;
  send?(message: FromProgram, done: (error: Error | null) => void): unknown;
  on(event: 'message', heard: (message: unknown) => void): unknown;
  on(event: 'disconnect', heard: () => void): unknown;
  disconnect?(): void;
}

export interface PanelSide {
  readonly say: (text: string) => void;
  readonly questions: Pick<FactoryWiring, 'confirm' | 'ask' | 'line'>;
  /** Waits until everything was sent, and closes the channel, which would keep the program alive. */
  readonly finish: () => Promise<void>;
}

const written = (): Promise<never> =>
  Promise.reject(new FactoryError('this step needs typed words: run it in a terminal'));

/**
 * The person at the other end of the channel. `stop` is called when they stop the run, and
 * when the channel closes: the IDE is gone, and nobody could answer or stop any more.
 */
export function panelSide(channel: Channel, stop: () => void): PanelSide {
  if (channel.send === undefined) throw new FactoryError(`${PANEL_WORD} is for the IDE only`);
  const open = new Map<number, (answer: boolean) => void>();
  let asked = 0;
  let last: Promise<void> = Promise.resolve();
  const tell = (message: FromProgram): void => {
    // Nobody hears a message after the channel closed.
    if (channel.connected !== true) return;
    last = new Promise((done) => {
      channel.send?.(message, () => {
        done();
      });
    });
  };
  const settle = (id: number, answer: boolean): void => {
    open.get(id)?.(answer);
    open.delete(id);
  };
  channel.on('message', (message) => {
    if (!isRecord(message)) return;
    if (message.stop === true) stop();
    if (typeof message.id === 'number') settle(message.id, message.answer === true);
  });
  channel.on('disconnect', () => {
    for (const id of [...open.keys()]) settle(id, false);
    stop();
  });
  return {
    say: (text) => {
      tell({ say: text });
    },
    questions: {
      confirm: (question) => {
        if (channel.connected !== true) return Promise.resolve(false);
        const id = (asked += 1);
        return new Promise((done) => {
          open.set(id, done);
          tell({ ask: question, id });
        });
      },
      ask: written,
      line: written,
    },
    finish: async () => {
      await last;
      if (channel.connected === true) channel.disconnect?.();
    },
  };
}

/**
 * Ends a program whose IDE is gone and whose clean-up hangs, on a network drive for example:
 * nobody is left to stop it once more. One that has cleaned up is over long before.
 */
export function endWhenGone(channel: Channel, end: () => void, ms = PROGRAMS.orphanMs): void {
  channel.on('disconnect', () => {
    setTimeout(end, ms).unref();
  });
}
