// The Claude sign-in for the Setup view and the home page. Each check starts Claude Code, so
// the answer is kept until something could have changed it.

import * as vscode from 'vscode';

import type { ClaudeAuth, ClaudeModel, ClaudeModels } from 'factory-spine';

import { accountText, claudeState, type ClaudeState } from '@/factory/account';

import { showInformation } from './dialogs.ts';

const INSTALL_PAGE = 'https://code.claude.com/docs/en/setup';

/** The person's Claude Code, as the extension's entry found it. */
export interface ClaudeAccess {
  /** Looked for each time: it may be installed while the IDE runs. */
  claude(): { readonly auth: ClaudeAuth; readonly models: ClaudeModels } | undefined;
  openSignIn(): Promise<vscode.Terminal>;
}

async function openInstallPage(): Promise<void> {
  await vscode.env.openExternal(vscode.Uri.parse(INSTALL_PAGE));
}

/** Another sign-in takes the place of the one there is, in every program that uses it. */
async function agreesToChange(state: ClaudeState): Promise<boolean> {
  const question = `${accountText(state).short}. Sign in with another Claude account?`;
  const detail = 'It changes the account of Claude Code everywhere on this computer.';
  const yes = 'Sign in again';
  return (await vscode.window.showWarningMessage(question, { modal: true, detail }, yes)) === yes;
}

export class ClaudeAccount implements vscode.Disposable {
  readonly #access: ClaudeAccess;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly #stop = new AbortController();
  readonly #listening: readonly vscode.Disposable[];
  #state: ClaudeState = 'checking';
  #checking: Promise<ClaudeState> | undefined;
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
        if (focused && this.#state !== 'signed-in') void this.check();
      }),
    ];
  }

  get onDidChange(): vscode.Event<void> {
    return this.#changed.event;
  }

  /** What is known now; the first question starts the check. */
  get state(): ClaudeState {
    if (this.#state === 'checking') void this.check();
    return this.#state;
  }

  /** The same, once there is an answer. */
  async known(): Promise<ClaudeState> {
    return this.#state === 'checking' ? this.check() : this.#state;
  }

  check(): Promise<ClaudeState> {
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

  async #ask(): Promise<ClaudeState> {
    this.#models = undefined;
    const state = await claudeState(this.#access.claude()?.auth, this.#stop.signal);
    if (this.#stop.signal.aborted) return state;
    this.#state = state;
    // The Jobs view then offers the next step as a button.
    void vscode.commands.executeCommand('setContext', 'xype.factory.claude', state);
    this.#changed.fire();
    return state;
  }

  /** What a click on the account does: the next useful thing in its state. */
  async act(): Promise<void> {
    const state = await this.check();
    if (state === 'missing') {
      await openInstallPage();
    } else if (state === 'signed-out' || state === 'other-sign-in') await this.signIn();
    else await this.#menu(state);
  }

  async #menu(state: ClaudeState): Promise<void> {
    const { short, detail } = accountText(state);
    const other = { label: 'Sign in with another account…' };
    const again = { label: 'Check again' };
    const options = { title: `Claude: ${short}`, placeHolder: detail };
    const picked = await vscode.window.showQuickPick([other, again], options);
    if (picked === other) await this.signIn();
    else if (picked === again) await this.check();
  }

  /** Anthropic's own sign-in, in a terminal the person sees; it needs no project. */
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
    const state = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Asking Claude Code' },
      () => this.check(),
    );
    if (state === 'missing') {
      await openInstallPage();
      return;
    }
    if (state !== 'signed-out' && !(await agreesToChange(state))) return;
    this.#terminal = await this.#access.openSignIn();
  }

  /** The terminal closed: whatever a check that is on its way says is from before. */
  async #ended(): Promise<void> {
    this.#terminal = undefined;
    await this.#checking?.catch(() => undefined);
    if ((await this.check()) === 'signed-in') void showInformation('You are signed in to Claude.');
  }

  dispose(): void {
    this.#stop.abort();
    this.#changed.dispose();
    for (const listening of this.#listening) listening.dispose();
  }
}
