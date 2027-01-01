// Getting a project ready for its first job, with buttons alone: setup, GitHub's sign-in, the
// test account, and what to do about each thing that is still missing.

import * as vscode from 'vscode';

import type { Need } from 'factory-spine';

import { JIRA } from 'xype-config';

import { showInformation } from './dialogs.ts';
import type { Factory } from './factory.ts';
import type { Runs } from './runs.ts';

type Command = (of: unknown) => Promise<unknown>;

async function setUp(factory: Factory, runs: Runs): Promise<void> {
  const ready = await runs.follow('Factory: setting up this project', 'setup');
  if (ready) void showInformation('This project is ready. Start a job from a GitHub issue.');
  if (factory.isSetUp()) await factory.checkNeeds();
}

/** What a row of the Setup view passes along. */
const isNeed = (of: unknown): of is Need =>
  typeof of === 'object' && of !== null && 'name' in of && 'fix' in of;

async function explain(factory: Factory, of: unknown): Promise<void> {
  if (!isNeed(of) || of.fix === undefined) return;
  const [commit, again] = ['Open Source Control', 'Check Again'];
  const buttons = of.by === 'commit' ? [commit, again] : [again];
  const picked = await showInformation(`${of.name}: ${of.fix}`, ...buttons);
  if (picked === commit) await vscode.commands.executeCommand('workbench.view.scm');
  if (picked === again) await factory.checkNeeds();
}

/** A person needs a token of their own first; it is made on Atlassian's page, not here. */
async function connectJira(factory: Factory, runs: Runs): Promise<void> {
  const [open, have] = ['Open Atlassian’s Page', 'I Have a Token'];
  const detail =
    'Sign in there as you always do, with your private or your work e-mail address. Create an ' +
    'API token with scopes for Jira, with the scope read:jira-work, and copy it. Add the scope ' +
    'write:jira-work if the factory may also keep tickets up to date in your name; you are asked ' +
    'about that. Then come back here.';
  const question = 'You need an API token of your own Atlassian account.';
  const picked = await vscode.window.showInformationMessage(
    question,
    { modal: true, detail },
    open,
    have,
  );
  if (picked === undefined) return;
  if (picked === open) await vscode.env.openExternal(vscode.Uri.parse(JIRA.tokenPage));
  const done = await runs.follow('Factory: connecting Jira', 'connect-jira');
  factory.refresh();
  if (done) void showInformation('Jira is connected. Commit .factory/config.json if it changed.');
}

export function projectSetup(factory: Factory, runs: Runs): Readonly<Record<string, Command>> {
  return {
    setup: () => setUp(factory, runs),
    githubLogin: async () => {
      await runs.follow('Factory: waiting for GitHub’s page', 'github-login');
      await factory.checkAgain();
    },
    testAccount: async () => {
      const saved = await runs.follow('Factory: saving the test account', 'save-test-account');
      if (saved) void showInformation('The test account is saved on this computer.');
    },
    forgetTestAccount: async () => {
      const gone = await runs.follow('Factory: deleting the account', 'forget-test-account');
      if (gone) void showInformation('No test account is kept for this project any more.');
    },
    connectJira: () => connectJira(factory, runs),
    syncJira: async () => {
      const done = await runs.follow('Factory: bringing Jira up to date', 'jira-sync');
      if (done) void showInformation('The tickets in Jira show where their jobs stand.');
    },
    disconnectJira: async () => {
      const gone = await runs.follow('Factory: deleting your sign-in to Jira', 'disconnect-jira');
      if (gone) void showInformation('Your sign-in to Jira is not on this computer any more.');
    },
    need: (of) => explain(factory, of),
  };
}
