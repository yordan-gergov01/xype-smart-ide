// A command of the factory in a program of its own, without a terminal: it says what it does
// and asks over Node's channel between processes (the spine's `panel-channel.ts`). When the
// IDE ends, the channel closes, and the program stops as after Ctrl+C.

import { spawn } from 'node:child_process';

import { PANEL_WORD, type AnswerKind, type FromPanel } from 'factory-spine';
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
  /** What the person types; undefined when they close the question. Never kept or logged. */
  type(question: string, before: readonly string[], as: TypedKind): Promise<string | undefined>;
  /** The short code of GitHub's sign-in, and its page. */
  showCode(code: string): void;
}

export type TypedKind = Exclude<AnswerKind, 'yes'>;

export interface PanelRun {
  /** The program's own id, which its locks name. */
  readonly pid: number | undefined;
  /** Asks the program to stop and clean up; `ended` resolves once it has. */
  stop(): void;
  /** The exit code; null when the program was ended from outside. */
  readonly ended: Promise<number | null>;
}

/** The question without what only a terminal needs. */
const wordsOf = (question: string): string => question.replace(/\s*(?:\[y\/N\]|:)\s*$/, '');
const GITHUB_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const isTyped = (as: unknown): as is TypedKind =>
  as === 'line' || as === 'hidden' || as === 'lines';

/** What the program says and asks, passed to the person; the answers go to `tell`. */
function hear(person: PanelPerson, tell: (message: FromPanel) => void) {
  let said: string[] = [];
  const say = (text: string): void => {
    said.push(text);
    person.say(text);
  };
  const message = (heard: unknown): void => {
    const { say: text, show, ask, id, as, code } = heard as Readonly<Record<string, unknown>>;
    if (typeof text === 'string') say(text);
    // Stands with the question only: the output is kept in a file.
    if (typeof show === 'string') said.push(show);
    if (typeof code === 'string' && GITHUB_CODE.test(code)) person.showCode(code);
    if (typeof ask !== 'string' || typeof id !== 'number') return;
    const before = said;
    said = [];
    const question = wordsOf(ask);
    const asked: Promise<boolean | string | undefined> = isTyped(as)
      ? person.type(question, before, as)
      : person.confirm(question, before);
    void asked.then(
      (answer) => {
        tell({ answer: answer ?? false, id });
      },
      () => {
        tell({ answer: false, id });
      },
    );
  };
  return { say, message };
}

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
  const { say, message } = hear(person, tell);
  // Only an error the command did not expect lands here.
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    say(chunk.trim().slice(-PANEL.maxText));
  });
  child.on('message', message);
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
