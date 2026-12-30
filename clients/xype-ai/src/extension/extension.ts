// The extension's entry, bundled to `dist/extension.cjs`. `src/extension/` is the only code
// that imports `vscode`. It is not enabled in untrusted workspaces (package.json).

import { homedir } from 'node:os';
import { join } from 'node:path';

import * as vscode from 'vscode';

import { realWiring, type ModelStep } from 'factory-spine';

import { accountText } from '@/factory/account';
import type { Decision } from '@/factory/decisions';
import type { PanelPerson } from '@/factory/panel-run';
import { unfinishedJobs } from '@/factory/project-jobs';
import { rememberProject, trustedProjects } from '@/factory/trusted-projects';

import { BoardView } from './board-view.ts';
import { provideChanges, showChanges } from './changes-view.ts';
import { ClaudeAccount } from './claude-account.ts';
import { Dashboard } from './dashboard.ts';
import { showError, showInformation } from './dialogs.ts';
import { Factory } from './factory.ts';
import { jobPanels, type JobCommands } from './job-panel.ts';
import { chooseModels } from './model-picker.ts';
import { projectSetup } from './project-setup.ts';
import { Runs, startProgram } from './runs.ts';
import { SetupView } from './setup-view.ts';
import { signInTerminal } from './terminal.ts';

/** Claude's sign-in asks and says everything in the browser. */
const NOBODY: PanelPerson = {
  say: () => undefined,
  confirm: () => Promise.resolve(false),
  type: () => Promise.resolve(undefined),
  showCode: () => undefined,
};

export function activate(context: vscode.ExtensionContext): void {
  const dist = join(context.extensionPath, 'dist');
  const dashboard = new Dashboard(context.extensionPath, context.secrets);
  const account = new ClaudeAccount({
    claude: () => realWiring(process.env, new AbortController().signal).claude,
    signIn: () => startProgram(dist, homedir(), ['login'], NOBODY),
    openTerminal: () => signInTerminal(dist),
  });
  context.subscriptions.push(
    dashboard,
    account,
    vscode.commands.registerCommand('xype.dashboard.open', () => dashboard.open()),
    vscode.commands.registerCommand('xype.factory.unfinished', (of: unknown) =>
      unfinishedJobs(of, trustedProjects(context.globalState)),
    ),
    // For the home page: the sign-in in words, never more.
    vscode.commands.registerCommand('xype.factory.claude', async () =>
      accountText(await account.known()),
    ),
  );
  const root = vscode.workspace.workspaceFolders?.find(({ uri }) => uri.scheme === 'file');
  const factory = root === undefined ? undefined : new Factory(root.uri.fsPath);
  const setup = vscode.window.createTreeView('xype.factory.settings', {
    treeDataProvider: new SetupView(account, factory),
  });
  const view = vscode.window.createTreeView('xype.factory.board', {
    treeDataProvider: new BoardView(factory),
  });
  context.subscriptions.push(setup, view);
  // Also with Setup closed: the Jobs view offers the sign-in as a button.
  void account.known();
  register(context, commandsAnywhere(account, factory));
  if (factory === undefined) return;
  void rememberProject(context.globalState, factory.root).then(undefined, showError);
  const runs = new Runs(dist, factory.root);
  context.subscriptions.push(
    factory,
    runs,
    provideChanges(factory),
    account.onDidSignIn(() => {
      factory.checkAgain().catch(showError);
    }),
    // A page offers Stop only for a run of this window.
    runs.onDidChange(() => {
      factory.refresh();
    }),
  );
  register(context, commandsOf(factory, account, runs));
}

function register(
  context: vscode.ExtensionContext,
  commands: Readonly<Record<string, Command>>,
): void {
  for (const [name, command] of Object.entries(commands)) {
    context.subscriptions.push(
      vscode.commands.registerCommand(`xype.factory.${name}`, async (of?: unknown) => {
        await command(of).catch(showError);
      }),
    );
  }
}

type Command = (of: unknown) => Promise<unknown>;

/** What works without a project too: a person signs in before they open one. */
function commandsAnywhere(
  account: ClaudeAccount,
  factory: Factory | undefined,
): Readonly<Record<string, Command>> {
  return {
    account: () => account.act(),
    login: () => account.signIn(),
    refresh: async () => {
      factory?.refresh();
      await account.check();
      await factory?.checkAgain();
    },
  };
}

function commandsOf(
  factory: Factory,
  account: ClaudeAccount,
  runs: Runs,
): Readonly<Record<string, Command>> {
  const jobs: JobCommands = {
    canStop: (job) => runs.owns(job),
    stop: (job) => runs.stop(job),
    run: async (id) => {
      await runs.start('run', id);
    },
    check: async (id) => {
      await runs.start('check-preview', id);
    },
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
    watch: () => runs.follow('Factory: watching for new issues', 'watch'),
    explore: () => runs.follow('Factory: looking for problems', 'explore'),
    retro: () => runs.follow('Factory: looking for improvements', 'retro'),
    ...projectSetup(factory, runs),
    create: () => createJob(factory),
    models: (of) => chooseModels(factory, account, stepOf(of)),
    resetModels: () => factory.chooseModel('all', undefined),
  };
}

/** The step of a clicked row; a menu passes the row above the steps. */
const stepOf = (of: unknown): ModelStep | undefined =>
  typeof of === 'string' ? (of as ModelStep) : undefined;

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
