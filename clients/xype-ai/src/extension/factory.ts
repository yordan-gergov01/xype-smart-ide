// The open project's factory for the views: its jobs as the spine reads them, and an event
// when a job file changes.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as vscode from 'vscode';

import {
  ACTIVITY_FILE,
  activityLines,
  fileAt,
  FsJobStore,
  jobChanges,
  jobDetails,
  JobFolder,
  modelSettings,
  parseFactoryConfig,
  projectNeeds,
  projectReports,
  realWiring,
  Spine,
  systemClock,
  type ActivityLine,
  type FactoryConfig,
  type JobChanges,
  type JobDetails,
  type JiraPlace,
  type JobSummary,
  type ModelSetting,
  type ModelStep,
  type Need,
  type ReportStore,
  type SortedReport,
} from 'factory-spine';
import { PANEL } from 'xype-config';

import { decide, type Decision, type Outcome } from '@/factory/decisions';
import { chooseModel } from '@/factory/models';
import { projectJobs } from '@/factory/project-jobs';

/** A report a person added. */
export interface TypedReport {
  readonly ref: string;
  readonly title: string;
}

export class Factory implements vscode.Disposable {
  readonly root: string;
  readonly #folder: JobFolder;
  readonly #spine: Spine;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly #acted = new vscode.EventEmitter<void>();
  readonly #stop = new AbortController();
  readonly #watchers: readonly vscode.FileSystemWatcher[];
  readonly #focus: vscode.Disposable;
  #timer: NodeJS.Timeout | undefined;
  #needs: readonly Need[] = [];
  #actedTimer: NodeJS.Timeout | undefined;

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
        event(({ path }) => {
          // Several lines a second while an agent works: only the open page wants them.
          if (path.endsWith(`/${ACTIVITY_FILE}`)) this.#act();
          else this.refresh();
        });
      }
    }
  }

  get onDidChange(): vscode.Event<void> {
    return this.#changed.event;
  }

  /** A run noted what it does; nothing else about the jobs changed. */
  get onDidAct(): vscode.Event<void> {
    return this.#acted.event;
  }

  #act(): void {
    this.#actedTimer ??= setTimeout(() => {
      this.#actedTimer = undefined;
      this.#acted.fire();
    }, PANEL.quietMs);
  }

  refresh(): void {
    // Not started again by later events, so a busy job still shows.
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      this.#changed.fire();
    }, PANEL.quietMs);
  }

  isSetUp(): boolean {
    return existsSync(join(this.root, '.factory', 'config.json'));
  }

  /** What a first job still lacked when it was last looked at. */
  get needs(): readonly Need[] {
    return this.#needs;
  }

  /** Looks again: it asks Claude Code, Docker and GitHub, so only when the person wants it. */
  async checkNeeds(): Promise<readonly Need[]> {
    const all = await projectNeeds(this.root, realWiring(process.env, this.#stop.signal));
    this.#needs = all.filter(({ fix, optional }) => fix !== undefined && optional !== true);
    this.refresh();
    return this.#needs;
  }

  /** Looks again only while something was missing: a sign-in or a commit may have settled it. */
  async checkAgain(): Promise<void> {
    if (this.#needs.length > 0) await this.checkNeeds();
  }

  /** Undefined for missing or broken settings, which have a row of their own. */
  #config(): FactoryConfig | undefined {
    try {
      return parseFactoryConfig(readFileSync(join(this.root, '.factory', 'config.json'), 'utf8'));
    } catch {
      return undefined;
    }
  }

  /** Whether the browser checks sign in, so a test account is of use. */
  signsIn(): boolean {
    return this.#config()?.verify?.signIn !== undefined;
  }

  /** The Jira project this project works for. */
  jira(): JiraPlace | undefined {
    return this.#config()?.jira;
  }

  jobs(): Promise<readonly JobSummary[]> {
    return projectJobs(this.root);
  }

  #store(): Promise<ReportStore> {
    return projectReports(this.root, realWiring(process.env, this.#stop.signal).xypeHome);
  }

  /** What the triage made of the reports, as it was left. */
  async reports(): Promise<readonly SortedReport[]> {
    return (await this.#store()).sorted();
  }

  /** What a person added and no triage has sorted yet. */
  async notSorted(): Promise<readonly TypedReport[]> {
    return (await this.#store()).notSorted();
  }

  async addReport(words: string): Promise<void> {
    await (await this.#store()).add(words);
  }

  async dropReport(ref: string): Promise<void> {
    const gone = await (await this.#store()).drop(ref);
    this.refresh();
    if (!gone)
      throw new Error('Only a report you added can be deleted; close others at their source.');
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

  /** What the job's last run did so far; fails when it cannot be read. */
  async activity(id: string): Promise<readonly ActivityLine[]> {
    return activityLines((await this.#folder.read(id, ACTIVITY_FILE)) ?? '');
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
    clearTimeout(this.#actedTimer);
    this.#acted.dispose();
    this.#stop.abort();
    this.#changed.dispose();
    this.#focus.dispose();
    for (const watcher of this.#watchers) watcher.dispose();
  }
}
