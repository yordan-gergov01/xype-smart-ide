// The open project's factory for the views: its jobs as the spine reads them, and an event
// when a job file changes.

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import * as vscode from 'vscode';

import {
  fileAt,
  FsJobStore,
  jobChanges,
  jobDetails,
  JobFolder,
  modelSettings,
  realWiring,
  Spine,
  systemClock,
  type JobChanges,
  type JobDetails,
  type JobSummary,
  type ModelSetting,
  type ModelStep,
} from 'factory-spine';

import { decide, type Decision, type Outcome } from '@/factory/decisions';
import { chooseModel } from '@/factory/models';
import { projectJobs } from '@/factory/project-jobs';

/** One stage writes several files; the views read them once. */
const QUIET_MS = 300;

export class Factory implements vscode.Disposable {
  readonly root: string;
  readonly #folder: JobFolder;
  readonly #spine: Spine;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly #stop = new AbortController();
  readonly #watchers: readonly vscode.FileSystemWatcher[];
  readonly #focus: vscode.Disposable;
  #timer: NodeJS.Timeout | undefined;

  constructor(root: string) {
    this.root = root;
    this.#folder = new JobFolder(root);
    this.#spine = new Spine(new FsJobStore(root), systemClock);
    this.#watchers = ['.factory/jobs/**', '.factory/config.json'].map((glob) =>
      vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, glob)),
    );
    // A commit or a choice made elsewhere changes what the next run uses.
    this.#focus = vscode.window.onDidChangeWindowState(({ focused }) => {
      if (focused) this.refresh();
    });
    for (const watcher of this.#watchers) {
      for (const event of [watcher.onDidChange, watcher.onDidCreate, watcher.onDidDelete]) {
        event(() => {
          this.refresh();
        });
      }
    }
  }

  get onDidChange(): vscode.Event<void> {
    return this.#changed.event;
  }

  refresh(): void {
    // Not started again by later events, so a busy job still shows.
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.#changed.fire();
    }, QUIET_MS);
  }

  isSetUp(): boolean {
    return existsSync(join(this.root, '.factory', 'config.json'));
  }

  jobs(): Promise<readonly JobSummary[]> {
    return projectJobs(this.root);
  }

  /** The model the next run of each step uses. */
  models(): Promise<readonly ModelSetting[]> {
    return modelSettings(this.root, realWiring(process.env, this.#stop.signal).xypeHome);
  }

  async chooseModel(step: ModelStep | 'all', model: string | undefined): Promise<void> {
    const wiring = realWiring(process.env, this.#stop.signal);
    await chooseModel(this.root, step, model, wiring);
    this.refresh();
  }

  async details(id: string): Promise<JobDetails> {
    return jobDetails(this.#folder, await this.#spine.get(id));
  }

  async changes(id: string): Promise<JobChanges | undefined> {
    return jobChanges(this.root, this.#folder, await this.#spine.get(id));
  }

  fileAt(commit: string, path: string): Promise<string> {
    return fileAt(this.root, commit, path);
  }

  async decide(decision: Decision): Promise<Outcome> {
    const person = {
      confirm: async (question: string, yes: string) =>
        (await vscode.window.showWarningMessage(question, { modal: true }, yes)) === yes,
    };
    const wiring = realWiring(process.env, this.#stop.signal);
    const outcome = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Factory: one moment' },
      () => decide(this.root, decision, { wiring, person }),
    );
    this.refresh();
    return outcome;
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#stop.abort();
    this.#changed.dispose();
    this.#focus.dispose();
    for (const watcher of this.#watchers) watcher.dispose();
  }
}
