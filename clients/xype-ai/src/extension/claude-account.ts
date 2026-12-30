// The Claude sign-in for the Setup view and the home page. Each check starts Claude Code, so
// the answer is kept until something could have changed it.

import * as vscode from 'vscode';

import type { ClaudeAuth, ClaudeModel, ClaudeModels } from 'factory-spine';
import { CLAUDE } from 'xype-config';

import { accountText, claudeSignIn, type SignIn } from '@/factory/account';
import type { PanelRun } from '@/factory/panel-run';

import { showError, showInformation } from './dialogs.ts';

/** The person's Claude Code, as the extension's entry found it. */
export interface ClaudeAccess {
  /** Looked for each time: it may be installed while the IDE runs. */
  claude(): { readonly auth: ClaudeAuth; readonly models: ClaudeModels } | undefined;
  /** Anthropic's own sign-in, in the browser alone. */
  signIn(): Promise<Pick<PanelRun, 'ended' | 'stop'>>;
  /** The same in a terminal, for when no browser opens. */
  openTerminal(): Promise<vscode.Terminal>;
}

async function openInstallPage(): Promise<void> {
  await vscode.env.openExternal(vscode.Uri.parse(CLAUDE.installPage));
}

/** Another sign-in takes the place of the one there is, in every program that uses it. */
async function agreesToChange(now: SignIn): Promise<boolean> {
  const question = `${accountText(now).short}. Sign in with another Claude account?`;
  const detail = 'It changes the account of Claude Code everywhere on this computer.';
  const yes = 'Sign in again';
  return (await vscode.window.showWarningMessage(question, { modal: true, detail }, yes)) === yes;
}

export class ClaudeAccount implements vscode.Disposable {
  readonly #access: ClaudeAccess;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly #signedIn = new vscode.EventEmitter<void>();
  readonly #stop = new AbortController();
  readonly #listening: readonly vscode.Disposable[];
  #now: SignIn = { state: 'checking' };
  #checking: Promise<SignIn> | undefined;
  #terminal: vscode.Terminal | undefined;
  #signingIn: Promise<void> | undefined;
  #models: Promise<readonly ClaudeModel[]> | undefined;

  constructor(access: ClaudeAccess) {
    this.#access = access;
    this.#listening = [
      vscode.window.onDidCloseTerminal((closed) => {
        if (closed === this.#terminal) void this.#ended();
      }),
      // The person may have installed Claude Code or signed in elsewhere meanwhile.
      vscode.window.onDidChangeWindowState(({ focused }) => {
        if (focused && this.#now.state !== 'signed-in') void this.check();
      }),
    ];
  }

  get onDidChange(): vscode.Event<void> {
    return this.#changed.event;
  }

  /** A sign-in from here went well, whichever way it was started. */
  get onDidSignIn(): vscode.Event<void> {
    return this.#signedIn.event;
  }

  /** What is known now; the first question starts the check. */
  get now(): SignIn {
    if (this.#now.state === 'checking') void this.check();
    return this.#now;
  }

  /** The same, once there is an answer. */
  async known(): Promise<SignIn> {
    return this.#now.state === 'checking' ? this.check() : this.#now;
  }

  check(): Promise<SignIn> {
    this.#checking ??= this.#ask().finally(() => (this.#checking = undefined));
    return this.#checking;
  }

  /**
   * The models of the person's plan, as Claude Code lists them. Kept until the next check of
   * the sign-in, since another account may have others; a failure is not kept.
   */
  models(): Promise<readonly ClaudeModel[]> {
    if (this.#models !== undefined) return this.#models;
    const asked = this.#list();
    this.#models = asked;
    asked.catch(() => {
      // Another account may have been asked meanwhile.
      if (this.#models === asked) this.#models = undefined;
    });
    return asked;
  }

  async #list(): Promise<readonly ClaudeModel[]> {
    const claude = this.#access.claude();
    if (claude === undefined) throw new Error('Claude Code was not found');
    return claude.models.list(this.#stop.signal);
  }

  async #ask(): Promise<SignIn> {
    this.#models = undefined;
    const now = await claudeSignIn(this.#access.claude()?.auth, this.#stop.signal);
    if (this.#stop.signal.aborted) return now;
    this.#now = now;
    // The Jobs view then offers the next step as a button.
    void vscode.commands.executeCommand('setContext', 'xype.factory.claude', now.state);
    this.#changed.fire();
    return now;
  }

  /** What a click on the account does: the next useful thing in its state. */
  async act(): Promise<void> {
    const now = await this.check();
    if (now.state === 'missing') {
      await openInstallPage();
    } else if (now.state === 'signed-out' || now.state === 'other-sign-in') await this.signIn();
    else await this.#menu(now);
  }

  async #menu(now: SignIn): Promise<void> {
    const { short, detail } = accountText(now);
    const other = { label: 'Sign in with another account…' };
    const again = { label: 'Check again' };
    const options = { title: `Claude: ${short}`, placeHolder: detail };
    const picked = await vscode.window.showQuickPick([other, again], options);
    if (picked === other) await this.signIn();
    else if (picked === again) await this.check();
  }

  /** Anthropic's own sign-in, in the person's browser; it needs no project. */
  signIn(): Promise<void> {
    if (this.#terminal !== undefined) {
      this.#terminal.show();
      return Promise.resolve();
    }
    // A second click while the first is on its way opens nothing more.
    this.#signingIn ??= this.#start().finally(() => (this.#signingIn = undefined));
    return this.#signingIn;
  }

  async #start(): Promise<void> {
    const now = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Asking Claude Code' },
      () => this.check(),
    );
    if (now.state === 'missing') {
      await openInstallPage();
      return;
    }
    if (now.state !== 'signed-out' && !(await agreesToChange(now))) return;
    await this.#inBrowser();
  }

  /** Waits for the browser; when nothing came of it, offers the way with a terminal. */
  async #inBrowser(): Promise<void> {
    const run = await this.#access.signIn();
    const title = 'Finish signing in to Claude in your browser. No page there? Cancel this';
    const { Notification } = vscode.ProgressLocation;
    const options = { location: Notification, title, cancellable: true };
    const code = await vscode.window.withProgress(options, (_progress, cancelled) => {
      cancelled.onCancellationRequested(() => {
        run.stop();
      });
      return run.ended;
    });
    if (code === 0) {
      await this.#ended();
      return;
    }
    // Not awaited: the message may stay, and a new click on the account must still work.
    void this.#offerTerminal().catch(showError);
  }

  async #offerTerminal(): Promise<void> {
    const other = 'Try in a Terminal';
    const picked = await showInformation('The sign-in to Claude did not finish.', other);
    if (picked === other) this.#terminal ??= await this.#access.openTerminal();
  }

  /** The sign-in is over: whatever a check that is on its way says is from before. */
  async #ended(): Promise<void> {
    this.#terminal = undefined;
    await this.#checking?.catch(() => undefined);
    const now = await this.check();
    if (now.state !== 'signed-in') return;
    this.#signedIn.fire();
    void showInformation(`${accountText(now).short}.`);
  }

  dispose(): void {
    this.#stop.abort();
    this.#changed.dispose();
    this.#signedIn.dispose();
    for (const listening of this.#listening) listening.dispose();
  }
}
