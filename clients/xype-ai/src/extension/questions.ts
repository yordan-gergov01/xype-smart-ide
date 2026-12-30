// The questions of the factory's commands as dialogs. What a person types goes to the program
// that asked and nowhere else.

import * as vscode from 'vscode';

import { printable } from 'factory-spine';
import { GITHUB, PANEL } from 'xype-config';

import type { TypedKind } from '@/factory/panel-run';

const SCHEME = 'xype-factory-question';
/** The long texts that were opened, by the number in their address. */
const texts = new Map<string, string>();
let opened = 0;

/** Lets the editor show a text that is too long for a dialog; nobody can change it there. */
export function provideTexts(): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
      provideTextDocumentContent: ({ query }) => texts.get(query) ?? '',
    }),
    vscode.workspace.onDidCloseTextDocument(({ uri }) => {
      if (uri.scheme === SCHEME) texts.delete(uri.query);
    }),
  );
}

/** Opens the text; resolves with its number, which its tab and its question both show. */
async function openText(text: string): Promise<string> {
  const query = String((opened += 1));
  texts.set(query, text);
  const path = `/Text ${query} to read.txt`;
  const uri = vscode.Uri.from({ scheme: SCHEME, path, query });
  await vscode.window.showTextDocument(uri, { preview: false });
  return query;
}

const fits = (text: string): boolean =>
  text.length <= PANEL.dialogChars && text.split('\n').length <= PANEL.dialogLines;

/** A question with everything said before it; true only for a click on `yes`. */
export async function confirm(
  yes: string,
  question: string,
  before: readonly string[],
  gone: vscode.CancellationToken,
): Promise<boolean> {
  const detail = printable(before.join('\n'));
  const asked = printable(question);
  if (fits(detail)) {
    const options = { modal: true, detail };
    return (await vscode.window.showWarningMessage(asked, options, yes)) === yes;
  }
  // A dialog could cut it off, and would cover the text: the question stands beside it.
  const number = await openText(detail);
  const answer = { label: yes };
  // Stays until it is answered or the command is stopped; a notification would go away.
  const options = {
    title: `Text ${number}: ${asked}`,
    placeHolder: 'Read the open text first',
    ignoreFocusOut: true,
  };
  return (await vscode.window.showQuickPick([{ label: 'No' }, answer], options, gone)) === answer;
}

const box = (
  options: vscode.InputBoxOptions,
  gone: vscode.CancellationToken,
): Thenable<string | undefined> =>
  // The person may have to look something up in another window.
  vscode.window.showInputBox({ ignoreFocusOut: true, ...options }, gone);

/** One box per line, until one is left empty. */
async function lines(prompt: string, gone: vscode.CancellationToken): Promise<string | undefined> {
  const all: string[] = [];
  for (;;) {
    const title = `Line ${String(all.length + 1)}`;
    const placeHolder = `Leave it empty when there is ${all.length === 0 ? 'none' : 'no more'}`;
    const line = await box({ title, prompt, placeHolder }, gone);
    if (line === undefined) return undefined;
    if (line.trim() === '') return all.join('\n');
    all.push(line);
  }
}

/** What the person types; undefined when they close the box, or `gone` closes it. */
export async function typed(
  question: string,
  before: readonly string[],
  { as, gone }: { readonly as: TypedKind; readonly gone: vscode.CancellationToken },
): Promise<string | undefined> {
  const prompt = printable(question);
  // A box has one line of room: what has to be read first gets a dialog of its own.
  if (before.length > 0 && !(await confirm('Continue', prompt, before, gone))) return undefined;
  return as === 'lines' ? lines(prompt, gone) : box({ prompt, password: as === 'hidden' }, gone);
}

/**
 * The code goes to the clipboard, and GitHub's own page opens; no program chooses the page.
 * False when the person closed the dialog.
 */
export async function showCode(code: string): Promise<boolean> {
  const question = `Your code for GitHub: ${printable(code)}`;
  const detail =
    'Go on only if you started this sign-in yourself. GitHub’s page opens in your browser: ' +
    'paste the code there, and allow it only when the page names GitHub CLI.';
  const open = 'Copy and Open GitHub';
  const picked = await vscode.window.showInformationMessage(
    question,
    { modal: true, detail },
    open,
  );
  if (picked !== open) return false;
  await vscode.env.clipboard.writeText(code);
  if (await vscode.env.openExternal(vscode.Uri.parse(GITHUB.signInPage))) return true;
  throw new Error(`no browser opened: go to ${GITHUB.signInPage} yourself and start again`);
}
