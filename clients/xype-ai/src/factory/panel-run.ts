// A command of the factory in a program of its own, without a terminal: it says what it does
// and asks over Node's channel between processes (the spine's `panel-channel.ts`). When the
// IDE ends, the channel closes, and the program stops as after Ctrl+C.

import { spawn } from 'node:child_process';

import { PANEL_WORD, type FromPanel } from 'factory-spine';
import { PANEL } from 'xype-config';

export interface PanelCommand {
  /** The Node.js that runs it, by its absolute path. */
  readonly node: string;
  /** The factory's command line. */
  readonly cli: string;
  /** The command and its argument. */
  readonly words: readonly string[];
  readonly root: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface PanelPerson {
  /** One line of what the command says. */
  say(text: string): void;
  /** The question with what was said before it; false for anything but a clear yes. */
  confirm(question: string, before: readonly string[]): Promise<boolean>;
}

export interface PanelRun {
  /** The program's own id, which its locks name. */
  readonly pid: number | undefined;
  /** Asks the program to stop and clean up; `ended` resolves once it has. */
  stop(): void;
  /** The exit code; null when the program was ended from outside. */
  readonly ended: Promise<number | null>;
}

const wordsOf = (question: string): string => question.replace(/\s*\[y\/N\]\s*$/, '');

/** Starts the command; resolves once its program runs. */
export function startRun(command: PanelCommand, person: PanelPerson): Promise<PanelRun> {
  const { node, cli, words, root, env } = command;
  const child = spawn(node, [cli, PANEL_WORD, ...words, '--root', root], {
    cwd: root,
    env,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    shell: false,
    windowsHide: true,
    // Windows ends every other child together with the IDE, before it can clean up.
    detached: true,
  });
  const tell = (message: FromPanel): void => {
    if (child.connected) child.send(message, () => undefined);
  };
  let said: string[] = [];
  const say = (text: string): void => {
    said.push(text);
    person.say(text);
  };
  // Only an error the command did not expect lands here.
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    say(chunk.trim().slice(-PANEL.maxText));
  });
  child.on('message', (message: unknown) => {
    const { say: text, ask, id } = message as Readonly<Record<string, unknown>>;
    if (typeof text === 'string') say(text);
    if (typeof ask !== 'string' || typeof id !== 'number') return;
    const before = said;
    said = [];
    void person.confirm(wordsOf(ask), before).then(
      (answer) => {
        tell({ answer, id });
      },
      () => {
        tell({ answer: false, id });
      },
    );
  });
  const ended = new Promise<number | null>((done) => child.once('close', done));
  return new Promise((started, failed) => {
    child.once('error', failed);
    child.once('spawn', () => {
      started({
        pid: child.pid,
        stop: () => {
          tell({ stop: true });
        },
        ended,
      });
    });
  });
}
