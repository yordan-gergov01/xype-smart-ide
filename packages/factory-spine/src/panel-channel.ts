import { DOCUMENTS, PROGRAMS } from 'xype-config';

import type { FactoryWiring } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';

/** The first word of a command line the IDE's panel starts, which talks over a channel. */
export const PANEL_WORD = '--panel';
/** The only commands it starts so; decisions about a job have dialogs of their own. */
export const PANEL_COMMANDS: ReadonlySet<string> = new Set([
  'run',
  'watch',
  'check-preview',
  'setup',
  'login',
  'github-login',
  'save-test-account',
  'forget-test-account',
  'create',
  'tickets',
  'connect-jira',
  'disconnect-jira',
  'jira-sync',
  'explore',
  'retro',
  'triage',
]);

/** What a question wants: a yes, one line, one line that does not show, or several lines. */
export type AnswerKind = 'yes' | 'line' | 'hidden' | 'lines';

/** What the program tells the panel. */
export type FromProgram =
  | { readonly say: string }
  /** A text to read before the next question; not a line of the output, which is kept. */
  | { readonly show: string }
  | { readonly ask: string; readonly id: number; readonly as: AnswerKind }
  /** The short code for GitHub's sign-in page; never a line of the output. */
  | { readonly code: string };

/** What the panel tells the program; `false` also for a question the person closed. */
export type FromPanel =
  { readonly answer: boolean | string; readonly id: number } | { readonly stop: true };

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
  readonly show: (text: string) => void;
  readonly questions: Pick<FactoryWiring, 'confirm' | 'ask' | 'line'>;
  readonly showCode: (code: string) => void;
  /** Waits until everything was sent, and closes the channel, which would keep the program alive. */
  readonly finish: () => Promise<void>;
}

type Tell = (message: FromProgram) => void;

/** Asks one question at a time to a number; `settle` takes the answer to it, once. */
class OpenQuestions {
  readonly #channel: Channel;
  readonly #tell: Tell;
  readonly #open = new Map<number, (answer: unknown) => void>();
  #asked = 0;
  #closed = false;

  constructor(channel: Channel, tell: Tell) {
    this.#channel = channel;
    this.#tell = tell;
  }

  settle(id: number, answer: unknown): void {
    this.#open.get(id)?.(answer);
    this.#open.delete(id);
  }

  /** The person stopped the command, or is gone: no answer counts any more. */
  close(): void {
    this.#closed = true;
    for (const id of [...this.#open.keys()]) this.settle(id, false);
  }

  #put(ask: string, as: AnswerKind): Promise<unknown> {
    if (this.#closed || this.#channel.connected !== true) return Promise.resolve(false);
    const id = (this.#asked += 1);
    return new Promise((done) => {
      this.#open.set(id, done);
      this.#tell({ ask, id, as });
    });
  }

  async confirm(ask: string): Promise<boolean> {
    return (await this.#put(ask, 'yes')) === true;
  }

  async typed(ask: string, as: AnswerKind): Promise<string> {
    const answer = await this.#put(ask, as);
    // Closing the box is no empty answer: the command ends, as after Ctrl+C.
    if (typeof answer !== 'string') throw new FactoryError('Stopped.');
    if (answer.length > DOCUMENTS.maxChars) throw new FactoryError('the answer is too long');
    return answer;
  }
}

/**
 * The person at the other end of the channel. `stop` is called when they stop the run, and
 * when the channel closes: the IDE is gone, and nobody could answer or stop any more.
 */
export function panelSide(channel: Channel, stop: () => void): PanelSide {
  if (channel.send === undefined) throw new FactoryError(`${PANEL_WORD} is for the IDE only`);
  let last: Promise<void> = Promise.resolve();
  const tell: Tell = (message) => {
    // Nobody hears a message after the channel closed.
    if (channel.connected !== true) return;
    last = new Promise((done) => {
      channel.send?.(message, () => {
        done();
      });
    });
  };
  const open = new OpenQuestions(channel, tell);
  channel.on('message', (message) => {
    if (!isRecord(message)) return;
    if (message.stop === true) {
      open.close();
      stop();
    }
    if (typeof message.id === 'number') open.settle(message.id, message.answer);
  });
  channel.on('disconnect', () => {
    open.close();
    stop();
  });
  return {
    say: (text) => {
      tell({ say: text });
    },
    show: (text) => {
      tell({ show: text });
    },
    questions: {
      confirm: (ask) => open.confirm(ask),
      ask: async (ask) => (await open.typed(ask, 'lines')).trim(),
      line: (ask, hidden) => open.typed(ask, hidden ? 'hidden' : 'line'),
    },
    showCode: (code) => {
      tell({ code });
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
