// The extension's entry, bundled to `dist/extension.cjs`. `src/extension/` is the only code
// that imports `vscode`. It is not enabled in untrusted workspaces (package.json).

import { join } from 'node:path';

import * as vscode from 'vscode';

import type { Decision } from '@/factory/decisions';
import { unfinishedJobs } from '@/factory/project-jobs';
import { rememberProject, trustedProjects } from '@/factory/trusted-projects';

import { BoardView } from './board-view.ts';
import { provideChanges, showChanges } from './changes-view.ts';
import { Dashboard } from './dashboard.ts';
import { showError, showInformation } from './dialogs.ts';
import { Factory } from './factory.ts';
import { jobPanels, type JobCommands } from './job-panel.ts';
import { runInTerminal } from './terminal.ts';

export function activate(context: vscode.ExtensionContext): void {
  const dashboard = new Dashboard(context.extensionPath, context.secrets);
  context.subscriptions.push(
    dashboard,
    vscode.commands.registerCommand('xype.dashboard.open', () => dashboard.open()),
    vscode.commands.registerCommand('xype.factory.unfinished', (of: unknown) =>
      unfinishedJobs(of, trustedProjects(context.globalState)),
    ),
  );
  const root = vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file');
  const factory = root === undefined ? undefined : new Factory(root.uri.fsPath);
  const view = vscode.window.createTreeView('xype.factory.board', {
    treeDataProvider: new BoardView(factory),
  });
  context.subscriptions.push(view);
  if (factory === undefined) return;
  void rememberProject(context.globalState, factory.root).then(undefined, showError);
  context.subscriptions.push(factory, provideChanges(factory));
  const dist = join(context.extensionPath, 'dist');
  for (const [name, command] of Object.entries(commandsOf(factory, dist))) {
    context.subscriptions.push(
      vscode.commands.registerCommand(`xype.factory.${name}`, async (of?: unknown) => {
        await command(of).catch(showError);
      }),
    );
  }
}

type Command = (of: unknown) => Promise<unknown>;

function commandsOf(factory: Factory, dist: string): Readonly<Record<string, Command>> {
  const inTerminal = (...words: string[]): Promise<void> =>
    runInTerminal(dist, factory.root, words);
  const jobs: JobCommands = {
    run: (id) => inTerminal('run', id),
    check: (id) => inTerminal('check-preview', id),
    changes: (id) => showChanges(factory, id),
  };
  const open = jobPanels(factory, jobs);
  const withJob =
    (act: (id: string) => Promise<void>): Command =>
    async (of) => {
      const id = await chosenJob(factory, of);
      if (id !== undefined) await act(id);
    };
  return {
    open: withJob(open),
    run: withJob(jobs.run),
    changes: withJob(jobs.changes),
    watch: () => inTerminal('watch'),
    login: () => inTerminal('login'),
    setup: () => inTerminal('setup'),
    create: () => createJob(factory),
    refresh: () => {
      factory.refresh();
      return Promise.resolve();
    },
  };
}

/** The job a board entry or another command names, or the one the person picks. */
async function chosenJob(factory: Factory, of: unknown): Promise<string | undefined> {
  if (typeof of === 'string') return of;
  if (typeof of === 'object' && of !== null && 'job' in of) {
    return (of as { readonly job: { readonly id: string } }).job.id;
  }
  const ids = (await factory.jobs()).map(({ job }) => job.id);
  return vscode.window.showQuickPick(ids, { placeHolder: 'Which job?' });
}

async function take(factory: Factory, decision: Decision, done: string): Promise<boolean> {
  const outcome = await factory.decide(decision);
  if (!outcome.done) throw new Error(outcome.message);
  void showInformation(done);
  return true;
}

async function createJob(factory: Factory): Promise<void> {
  const issue = await vscode.window.showInputBox({
    prompt: 'The number of an open GitHub issue with the label factory',
    validateInput: (text) => (/^[1-9][0-9]{0,9}$/.test(text) ? undefined : 'A positive number'),
  });
  if (issue === undefined) return;
  await take(factory, { kind: 'create', issue }, `Job issue-${issue} is ready to run.`);
}
