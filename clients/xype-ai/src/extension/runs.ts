// The factory's commands, started from the IDE without a terminal. The questions are dialogs;
// everything a command says is in the output "XYPE Factory" too.

import { join } from 'node:path';

import * as vscode from 'vscode';

import { printable } from 'factory-spine';

import { signInEnvironment } from '@/factory/environment';
import { findNode, NO_NODE } from '@/factory/node';
import { startRun, type PanelPerson, type PanelRun } from '@/factory/panel-run';

import { showError } from './dialogs.ts';
import { confirm, provideTexts, showCode, typed } from './questions.ts';

/** What the yes of a question is called on its button. */
const YES: Readonly<Record<string, string>> = {
  run: 'Run',
  watch: 'Watch',
  'check-preview': 'Check',
  explore: 'Yes',
  retro: 'Yes',
  triage: 'Sort',
  create: 'Start Job',
  'connect-jira': 'Yes',
};

/** A job at work, with the process its lock names. */
export interface RunningJob {
  readonly id: string;
  readonly pid: number | undefined;
}

export class Runs implements vscode.Disposable {
  readonly #dist: string;
  readonly #root: string;
  readonly #output = vscode.window.createOutputChannel('XYPE Factory');
  readonly #texts = provideTexts();
  readonly #changed = new vscode.EventEmitter<void>();
  /** By the words of the command; undefined while its program starts. */
  readonly #running = new Map<string, PanelRun | undefined>();
  /** The ones the person stopped: how they end is no error. */
  readonly #stopped = new WeakSet<PanelRun>();
  /** Closes the box a program waits for, once that program is stopped. */
  readonly #boxes = new WeakMap<PanelRun, vscode.CancellationTokenSource>();
  /** What a command said at its end, by its words. */
  readonly #said = new Map<string, string>();
  #disposed = false;

  constructor(dist: string, root: string) {
    this.#dist = dist;
    this.#root = root;
  }

  /** A command started or ended. */
  get onDidChange(): vscode.Event<void> {
    return this.#changed.event;
  }

  /** Whether a program of this window works on the job: its own run, or the watch. */
  owns(job: RunningJob): boolean {
    return this.#of(job) !== undefined;
  }

  /** Stops the program that works on the job; the job stays where it is. */
  async stop(job: RunningJob): Promise<void> {
    const run = this.#of(job);
    if (run === undefined) return;
    this.end(run);
    const { Notification } = vscode.ProgressLocation;
    const title = 'Factory: stopping and cleaning up, up to a minute';
    await vscode.window.withProgress({ location: Notification, title }, () => run.ended);
  }

  /** Starts the command and shows that it works until it ends; true when it went well. */
  async follow(title: string, ...words: readonly string[]): Promise<boolean> {
    const run = await this.start(...words);
    const { Notification } = vscode.ProgressLocation;
    const options = { location: Notification, title, cancellable: true };
    return vscode.window.withProgress(options, async (_progress, cancelled) => {
      cancelled.onCancellationRequested(() => {
        this.end(run);
      });
      return (await run.ended) === 0;
    });
  }

  /** The same, and then shows the last thing it said: some commands find nothing to do. */
  async followToEnd(title: string, ...words: readonly string[]): Promise<void> {
    if (!(await this.follow(title, ...words))) return;
    const said = this.#said.get(words.join(' '));
    if (said !== undefined) void vscode.window.showInformationMessage(printable(said));
  }

  /**
   * What a command that asks nothing answers, line by line. It is not written to the output,
   * which the IDE keeps in a file. Fails with the command's last line.
   */
  async answer(...words: readonly string[]): Promise<readonly string[]> {
    const lines: string[] = [];
    const no = (): Promise<undefined> => Promise.resolve(undefined);
    const run = await startProgram(this.#dist, this.#root, words, {
      say: (text) => lines.push(text),
      confirm: () => Promise.resolve(false),
      type: no,
      showCode: () => undefined,
    });
    if ((await run.ended) === 0) return lines;
    throw new Error(lines.at(-1) ?? `${words.join(' ')} was cut off before its end`);
  }

  /** Tells the program to stop, as the person asked: how it ends is no error. */
  end(run: PanelRun): void {
    this.#stopped.add(run);
    this.#boxes.get(run)?.cancel();
    run.stop();
  }

  #of({ id, pid }: RunningJob): PanelRun | undefined {
    const named = this.#running.get(`run ${id}`) ?? this.#running.get(`check-preview ${id}`);
    const all = [...this.#running.values()];
    return named ?? all.find((run) => run?.pid !== undefined && run.pid === pid);
  }

  /** Starts the command; resolves once its program runs, with the program. */
  async start(...words: readonly string[]): Promise<PanelRun> {
    const name = words.join(' ');
    if (this.#running.has(name)) throw new Error(`"${name}" runs already`);
    this.#running.set(name, undefined);
    try {
      const run = await this.#spawn(name, words);
      this.#running.set(name, run);
      this.#changed.fire();
      return run;
    } catch (error) {
      this.#running.delete(name);
      throw error;
    }
  }

  async #spawn(name: string, words: readonly string[]): Promise<PanelRun> {
    let last = '';
    let closed = false;
    const gone = new vscode.CancellationTokenSource();
    this.#write(`> ${name}`);
    const run: PanelRun = await startProgram(this.#dist, this.#root, words, {
      say: (text) => {
        last = text;
        this.#write(printable(text));
      },
      confirm: (question, before) =>
        confirm(YES[words[0] ?? ''] ?? 'Yes', question, before, gone.token),
      type: async (question, before, as) => {
        const answer = await typed(question, before, { as, gone: gone.token });
        closed ||= answer === undefined;
        return answer;
      },
      showCode: (code) => {
        const stop = (): void => {
          // Without the code there is nothing to wait for.
          closed = true;
          run.stop();
        };
        showCode(code).then(
          (opened) => {
            if (!opened) stop();
          },
          (error: unknown) => {
            showError(error);
            stop();
          },
        );
      },
    });
    this.#boxes.set(run, gone);
    void run.ended.then((code) => {
      gone.cancel();
      gone.dispose();
      this.#running.delete(name);
      this.#said.set(name, last);
      if (this.#disposed) return;
      const stopped = closed || this.#stopped.has(run);
      this.#write(`> ${name}: ${stopped ? 'stopped' : code === 0 ? 'ended' : 'failed'}`);
      this.#changed.fire();
      if (code !== 0 && !stopped) {
        // Ended from outside, its last line is no reason.
        const cut = code === null || last === '';
        showError(new Error(cut ? `${name} was cut off before its end` : last));
      }
    });
    return run;
  }

  /** A program that still cleans up can speak after the window is gone. */
  #write(line: string): void {
    if (!this.#disposed) this.#output.appendLine(line);
  }

  /** The programs hear that the IDE goes when their channel closes, and clean up themselves. */
  dispose(): void {
    this.#disposed = true;
    for (const run of this.#running.values()) run?.stop();
    this.#output.dispose();
    this.#texts.dispose();
    this.#changed.dispose();
  }
}

/** The hub's address and secret stay: the command line reports the job with them. */
function runEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
  const hub = Object.entries(env).filter(
    (entry): entry is [string, string] => /^XYPE_HUB_/i.test(entry[0]) && entry[1] !== undefined,
  );
  return { ...signInEnvironment(env), ...Object.fromEntries(hub) };
}

/** They have no use for the hub's secret. */
const SIGN_INS: ReadonlySet<string> = new Set([
  'login',
  'github-login',
  'connect-jira',
  'disconnect-jira',
  'tickets',
  'jira-sync',
]);

/** Starts the command line in `root` for the person who answers. */
export async function startProgram(
  dist: string,
  root: string,
  words: readonly string[],
  person: PanelPerson,
): Promise<PanelRun> {
  const node = await findNode(dist, process.env, process.platform);
  if (node === undefined) throw new Error(NO_NODE);
  const cli = join(dist, 'xype-factory', 'cli.mjs');
  // Of the IDE itself: no setting of a project takes part, and no terminal's.
  const environment = SIGN_INS.has(words[0] ?? '') ? signInEnvironment : runEnvironment;
  return startRun({ node, cli, words, root, env: environment(process.env) }, person);
}
