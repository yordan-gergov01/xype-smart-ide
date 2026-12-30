// The factory's commands that use the person's Claude plan, started from the IDE without a
// terminal. The questions are dialogs; everything a command says is in the output "XYPE
// Factory" too.

import { join } from 'node:path';

import * as vscode from 'vscode';

import { printable } from 'factory-spine';

import { signInEnvironment } from '@/factory/environment';
import { findNode, NO_NODE } from '@/factory/node';
import { startRun, type PanelRun } from '@/factory/panel-run';

import { showError } from './dialogs.ts';

/** What the yes of a question is called on its button. */
const YES: Readonly<Record<string, string>> = {
  run: 'Run',
  watch: 'Watch',
  'check-preview': 'Check',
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
  readonly #changed = new vscode.EventEmitter<void>();
  /** By the words of the command; undefined while its program starts. */
  readonly #running = new Map<string, PanelRun | undefined>();
  /** The ones the person stopped: how they end is no error. */
  readonly #stopped = new WeakSet<PanelRun>();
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

  /** Tells the program to stop, as the person asked: how it ends is no error. */
  end(run: PanelRun): void {
    this.#stopped.add(run);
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
    const node = await findNode(this.#dist, process.env, process.platform);
    if (node === undefined) throw new Error(NO_NODE);
    const cli = join(this.#dist, 'xype-factory', 'cli.mjs');
    let last = '';
    this.#write(`> ${name}`);
    const run = await startRun(
      // Of the IDE itself: no setting of a project takes part, and no terminal's.
      { node, cli, words, root: this.#root, env: runEnvironment(process.env) },
      {
        say: (text) => {
          last = text;
          this.#write(printable(text));
        },
        confirm: (question, before) => ask(YES[words[0] ?? ''] ?? 'Yes', question, before),
      },
    );
    void run.ended.then((code) => {
      this.#running.delete(name);
      if (this.#disposed) return;
      const stopped = this.#stopped.has(run);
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

async function ask(yes: string, question: string, before: readonly string[]): Promise<boolean> {
  const detail = printable(before.join('\n'));
  const options = { modal: true, detail };
  return (await vscode.window.showWarningMessage(printable(question), options, yes)) === yes;
}
