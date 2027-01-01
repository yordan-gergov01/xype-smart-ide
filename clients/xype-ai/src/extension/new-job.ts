// Starting a job: a ticket picked from the project's Jira, or a typed issue number or key.

import * as vscode from 'vscode';

import { isJiraKey, printable } from 'factory-spine';

import { isSignInProblem, ticketsIn, type Ticket } from '@/factory/tickets';

import { showInformation } from './dialogs.ts';
import type { Factory } from './factory.ts';
import type { Runs } from './runs.ts';

type Choice = vscode.QuickPickItem &
  ({ readonly ref: string } | { readonly does: 'type' | 'connect' | 'nothing' });

const TYPE: Choice = { label: '$(edit) Type a number or a key…', does: 'type', alwaysShow: true };

/** An icon is written `$(name)`: what others wrote may not draw one. */
const plain = (text: string): string => printable(text).replaceAll('$(', '$ (');

function choiceOf({ ref, title, priority }: Ticket): Choice {
  return { ref, label: `${ref}  ${plain(title)}`, description: plain(priority) };
}

function problemOf(why: string): Choice {
  const signIn = isSignInProblem(why);
  return {
    label: signIn ? '$(plug) Connect Jira…' : '$(warning) Jira does not answer',
    does: signIn ? 'connect' : 'nothing',
    detail: plain(why),
    alwaysShow: true,
  };
}

/** What waits in Jira, most important first; a Jira that does not answer still lets one type. */
async function choices(runs: Runs): Promise<Choice[]> {
  try {
    const lines = await runs.answer('tickets');
    const tickets = ticketsIn(lines).map(choiceOf);
    if (tickets.length > 0) return [...tickets, TYPE];
    const none = { label: '$(info) Nothing waits in Jira', detail: plain(lines.join(' ')) };
    return [TYPE, { ...none, does: 'nothing', alwaysShow: true }];
  } catch (error) {
    return [problemOf(error instanceof Error ? error.message : String(error)), TYPE];
  }
}

async function typedRef(withJira: boolean): Promise<string | undefined> {
  const number = 'The number of an open GitHub issue with the label factory';
  const prompt = withJira ? `${number}, or a Jira key like ABC-12` : number;
  const wrong = withJira ? 'A positive number, or a key like ABC-12' : 'A positive number';
  const right = (text: string): boolean =>
    /^[1-9][0-9]{0,9}$/.test(text) || (withJira && isJiraKey(text.toUpperCase()));
  return vscode.window.showInputBox({
    prompt,
    validateInput: (text) => (right(text.trim()) ? undefined : wrong),
  });
}

/** Its text can be long: the program shows it in the editor and asks beside it. */
async function fromTicket(factory: Factory, runs: Runs, ref: string): Promise<void> {
  await runs.follow(`Factory: reading ${ref}`, 'create', ref);
  factory.refresh();
  // A no ends the command as well as a yes does.
  const made = (await factory.jobs()).find(({ job }) => job.issue === ref);
  if (made !== undefined) ready(made.job.id);
}

const ready = (id: string): void => {
  void showInformation(`Job ${id} is ready to run.`);
};

/** The number or the key the person picked or typed; undefined when there is nothing to start. */
async function chosen(factory: Factory, runs: Runs): Promise<string | undefined> {
  if (factory.jira() === undefined) return typedRef(false);
  const placeHolder = 'Which ticket? You read its text before the job starts';
  const options = { placeHolder, matchOnDescription: true };
  const choice = await vscode.window.showQuickPick(choices(runs), options);
  if (choice === undefined) return undefined;
  if ('ref' in choice) return choice.ref;
  if (choice.does === 'connect') await vscode.commands.executeCommand('xype.factory.connectJira');
  return choice.does === 'type' ? typedRef(true) : undefined;
}

export async function createJob(factory: Factory, runs: Runs): Promise<void> {
  const issue = (await chosen(factory, runs))?.trim();
  if (issue === undefined) return;
  if (isJiraKey(issue.toUpperCase())) {
    await fromTicket(factory, runs, issue.toUpperCase());
    return;
  }
  const outcome = await factory.decide({ kind: 'create', issue });
  if (!outcome.done) throw new Error(outcome.message);
  ready(`issue-${issue}`);
}
