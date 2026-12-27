// One editor tab per job. The page only names an action; what the person read stays here,
// and the spine refuses to approve anything else.

import { randomBytes } from 'node:crypto';

import * as vscode from 'vscode';

import { mergeTarget, type JobDetails } from 'factory-spine';

import { offeredActions } from '@/factory/actions';
import type { Decision, Outcome } from '@/factory/decisions';
import { escapeHtml } from '@/factory/html';
import { jobPage } from '@/factory/page';
import { parseRequest, type PageRequest } from '@/factory/request';

import { showError, showInformation } from './dialogs.ts';
import type { Factory } from './factory.ts';

export interface JobCommands {
  readonly run: (id: string) => Promise<void>;
  readonly check: (id: string) => Promise<void>;
  readonly changes: (id: string) => Promise<void>;
}

const textOf = ({ documents }: JobDetails, name: string): string =>
  documents.find((document) => document.name === name)?.text ?? '';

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
    case 'resume':
    case 'record-merge':
    case 'cancel':
      return { kind: action, id };
    default:
      return undefined;
  }
}

interface Page {
  readonly details: JobDetails;
  readonly hasChanges: boolean;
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
    this.#panel.onDidDispose(() => {
      this.#draws += 1;
      changes.dispose();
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
    try {
      const details = await this.#factory.details(this.#id);
      page = { details, hasChanges: await this.#hasChanges() };
    } catch (error) {
      if (mine === this.#draws) this.#fail(error);
      return;
    }
    if (mine !== this.#draws) return;
    const drawn = JSON.stringify(page);
    if (drawn === this.#drawn) return;
    this.#drawn = drawn;
    this.#shown = { ...page, nonce: randomBytes(16).toString('hex') };
    this.#panel.webview.html = jobPage(this.#shown);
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
    if (request === undefined || request.page !== shown?.nonce || this.#busy) return;
    if (!offeredActions(shown.details, shown.hasChanges).includes(request.action)) return;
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
