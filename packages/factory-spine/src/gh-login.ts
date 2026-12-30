import { spawn, type ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';

import { GITHUB, PROGRAMS } from 'xype-config';

import type { Executable } from '#spine/claude-process-runner.ts';
import type { Env } from '#spine/find-program.ts';
import { ghEnv } from '#spine/gh-cli.ts';

/** The person's sign-in to GitHub, which `gh` keeps; nothing here reads it. */
export interface GitHubAccess {
  /** Whether GitHub accepts every sign-in `gh` keeps; false also when it cannot be asked. */
  signedIn(signal: AbortSignal): Promise<boolean>;
  /**
   * GitHub's own sign-in: `show` gets the short code the person types on GitHub's page.
   * Resolves with true once GitHub has accepted it.
   */
  signIn(show: (code: string) => void, signal: AbortSignal): Promise<boolean>;
}

const CODE = /one-time code: ([A-Z0-9]{4}-[A-Z0-9]{4})\b/;
const HOST = ['--hostname', GITHUB.host];
/** Every choice `gh` would ask about, so it asks nothing. */
const LOGIN = ['auth', 'login', ...HOST, '--git-protocol', 'https', '--skip-ssh-key', '--web'];

/** The real adapter: the person's `gh`, without a terminal. */
export class GhAccess implements GitHubAccess {
  readonly #executable: Executable;
  readonly #env: Record<string, string>;

  constructor(executable: Executable, env: Env) {
    this.#executable = executable;
    this.#env = ghEnv(env);
  }

  signedIn(signal: AbortSignal): Promise<boolean> {
    return worked(this.#start(['auth', 'status', ...HOST], signal, GITHUB.timeoutMs));
  }

  signIn(show: (code: string) => void, signal: AbortSignal): Promise<boolean> {
    const child = this.#start(LOGIN, signal);
    let said = '';
    let shown = false;
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      if (shown) return;
      said = `${said}${chunk}`.slice(-PROGRAMS.stderrTail);
      const code = CODE.exec(said)?.[1];
      if (code === undefined) return;
      shown = true;
      show(code);
    });
    return worked(child);
  }

  #start(args: readonly string[], signal: AbortSignal, timeout?: number): ChildProcess {
    return spawn(this.#executable.file, [...this.#executable.args, ...args], {
      // Not in a project, whose git settings would take part.
      cwd: homedir(),
      env: this.#env,
      stdio: ['ignore', 'ignore', 'pipe'],
      shell: false,
      windowsHide: true,
      signal,
      ...(timeout !== undefined && { timeout }),
    });
  }
}

/** True when the program ended well; one that could not start or was stopped did not. */
function worked(child: ChildProcess): Promise<boolean> {
  child.stderr?.resume();
  return new Promise((done) => {
    child.once('error', () => {
      done(false);
    });
    child.once('close', (code) => {
      done(code === 0);
    });
  });
}
