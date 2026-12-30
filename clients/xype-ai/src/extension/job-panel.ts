// One editor tab per job. The page only names an action; what the person read stays here,
// and the spine refuses to approve anything else.

import { randomBytes } from 'node:crypto';

import * as vscode from 'vscode';

import { mergeTarget, type ActivityLine, type JobDetails } from 'factory-spine';

import { offeredActions, type ActionId } from '@/factory/actions';
import { activityUpdate } from '@/factory/activity-view';
import type { Decision, Outcome } from '@/factory/decisions';
import { escapeHtml } from '@/factory/html';
import { jobPage } from '@/factory/page';
import { parseRequest, type PageRequest } from '@/factory/request';

import { showError, showInformation } from './dialogs.ts';
import type { Factory } from './factory.ts';
import type { RunningJob } from './runs.ts';

export interface JobCommands {
  /** Whether a program of this window works on the job, and so can be stopped here. */
  readonly canStop: (job: RunningJob) => boolean;
  readonly stop: (job: RunningJob) => Promise<void>;
  readonly run: (id: string) => Promise<void>;
  readonly check: (id: string) => Promise<void>;
  readonly changes: (id: string) => Promise<void>;
}

const textOf = ({ documents }: JobDetails, name: string): string =>
  documents.find((document) => document.name === name)?.text ?? '';

type PlainKind = 'resume' | 'record-merge' | 'cancel' | 'recover' | 'allow-more' | 'check-again';
/** Decisions about the job as it is, whatever the page shows. */
const PLAIN: ReadonlySet<ActionId> = new Set<PlainKind>([
  'resume',
  'record-merge',
  'cancel',
  'recover',
  'allow-more',
  'check-again',
]);

const atWork = ({ job, holder }: JobDetails): RunningJob => ({ id: job.id, pid: holder?.pid });

/** The decision behind a button, bound to the texts the page shows. */
function decisionOf({ action, text }: PageRequest, shown: JobDetails): Decision | undefined {
  const { id } = shown.job;
  switch (action) {
    case 'approve':
      return { kind: action, id, seen: textOf(shown, 'spec.md') };
    case 'answer':
      return { kind: action, id, seen: textOf(shown, 'intake.md'), text };
    case 'send-back':
      return { kind: action, id, text };
    case 'finish':
      return { kind: action, id, seen: textOf(shown, 'verify.md') };
    case 'merge':
      return shown.pull && { kind: action, id, seen: mergeTarget(shown.pull) };
    default:
      return PLAIN.has(action) ? { kind: action as PlainKind, id } : undefined;
  }
}

interface Page {
  readonly details: JobDetails;
  readonly hasChanges: boolean;
  readonly canStop: boolean;
  readonly nonce: string;
}

class JobPanel {
  readonly #factory: Factory;
  readonly #commands: JobCommands;
  readonly #id: string;
  readonly #panel: vscode.WebviewPanel;
  #shown: Page | undefined;
  #drawn = '';
  #busy = false;
  #visible = true;
  #draws = 0;

  constructor(factory: Factory, commands: JobCommands, id: string, onClosed: () => void) {
    this.#factory = factory;
    this.#commands = commands;
    this.#id = id;
    const { Active } = vscode.ViewColumn;
    this.#panel = vscode.window.createWebviewPanel('xype.factory.job', id, Active, {
      enableScripts: true,
      localResourceRoots: [],
    });
    const changes = factory.onDidChange(() => void this.draw());
    const acts = factory.onDidAct(() => {
      this.#follow();
    });
    // A tab in the background gets no messages; it is drawn anew when it is seen again.
    this.#panel.onDidChangeViewState(({ webviewPanel }) => {
      const seenAgain = webviewPanel.visible && !this.#visible;
      this.#visible = webviewPanel.visible;
      if (!seenAgain) return;
      this.#drawn = '';
      void this.draw();
    });
    this.#panel.onDidDispose(() => {
      this.#draws += 1;
      changes.dispose();
      acts.dispose();
      onClosed();
    });
    this.#panel.webview.onDidReceiveMessage((message: unknown) => this.#handle(message));
  }

  reveal(): void {
    this.#panel.reveal();
  }

  /** Reads the job and shows it, unless a later call or the closing of the tab came first. */
  async draw(): Promise<void> {
    const mine = ++this.#draws;
    let page: Omit<Page, 'nonce'>;
    let activity: readonly ActivityLine[] | undefined;
    try {
      const details = await this.#factory.details(this.#id);
      const canStop = details.running && this.#commands.canStop(atWork(details));
      page = { details, canStop, hasChanges: await this.#hasChanges() };
      // Without it the page lacks one part, not its buttons.
      activity = await this.#factory.activity(this.#id).catch(() => undefined);
    } catch (error) {
      if (mine === this.#draws) this.#fail(error);
      return;
    }
    if (mine !== this.#draws) return;
    const drawn = JSON.stringify(page);
    if (drawn === this.#drawn) {
      this.#follow();
      return;
    }
    this.#drawn = drawn;
    this.#shown = { ...page, nonce: randomBytes(16).toString('hex') };
    this.#panel.webview.html = jobPage({ ...this.#shown, activity });
  }

  /** New lines reach the open page as they are, so no click on it is lost to a new drawing. */
  #follow(): void {
    const running = this.#shown?.details.running ?? false;
    void this.#factory
      .activity(this.#id)
      .then((lines) => this.#panel.webview.postMessage(activityUpdate(lines, running)))
      // The tab was closed, or what it shows stays until the next line brings the rest.
      .catch(() => undefined);
  }

  /** Without git or the base commit the page only lacks one button. */
  async #hasChanges(): Promise<boolean> {
    const changes = await this.#factory.changes(this.#id).catch(() => undefined);
    return changes !== undefined;
  }

  #fail(error: unknown): void {
    this.#shown = undefined;
    this.#drawn = '';
    const message = error instanceof Error ? error.message : String(error);
    this.#panel.webview.html = `<!DOCTYPE html><p>${escapeHtml(message)}</p>`;
  }

  async #handle(message: unknown): Promise<void> {
    const request = parseRequest(message);
    const shown = this.#shown;
    if (request === undefined || request.page !== shown?.nonce) return;
    // The first stop waits for the end; one more is for a program whose clean-up hangs.
    if (this.#busy && request.action !== 'stop') return;
    if (!offeredActions(shown.details, shown).includes(request.action)) return;
    this.#busy = true;
    try {
      await this.#act(request, shown.details);
    } catch (error) {
      showError(error);
    } finally {
      this.#busy = false;
    }
  }

  async #act(request: PageRequest, shown: JobDetails): Promise<void> {
    if (request.action === 'run') return this.#commands.run(this.#id);
    if (request.action === 'stop') return this.#commands.stop(atWork(shown));
    if (request.action === 'check') return this.#commands.check(this.#id);
    if (request.action === 'changes') return this.#commands.changes(this.#id);
    if (request.action === 'pull') return openPull(shown);
    const decision = decisionOf(request, shown);
    if (decision === undefined) return;
    const outcome = await this.#factory.decide(decision);
    if (!outcome.done) {
      if (outcome.message !== '') showError(new Error(outcome.message));
      return;
    }
    void this.#next(outcome);
  }

  /** After a decision that lets the job go on, the next click starts it. */
  async #next({ message }: Outcome): Promise<void> {
    const run = message.endsWith('\tactive') ? ['Run'] : [];
    if ((await showInformation(message, ...run)) !== 'Run') return;
    await this.#commands.run(this.#id).catch(showError);
  }
}

async function openPull({ pull }: JobDetails): Promise<void> {
  if (pull === undefined || !pull.url.startsWith('https://github.com/')) {
    throw new Error('the job has no pull request on github.com');
  }
  await vscode.env.openExternal(vscode.Uri.parse(pull.url, true));
}

/** Opens the tab of a job, or the one it already has. */
export function jobPanels(factory: Factory, commands: JobCommands): (id: string) => Promise<void> {
  const open = new Map<string, JobPanel>();
  return async (id) => {
    const existing = open.get(id);
    const panel = existing ?? new JobPanel(factory, commands, id, () => open.delete(id));
    open.set(id, panel);
    if (existing === undefined) await panel.draw();
    else panel.reveal();
  };
}
