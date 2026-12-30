import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { CLAUDE } from 'xype-config';

import { childEnv, type Executable } from '#spine/claude-process-runner.ts';
import { ClaudeAuthError } from '#spine/errors.ts';
import { envValue, findProgram, pathDirs, type Env } from '#spine/find-program.ts';
import { isRegularFile } from '#spine/fs-paths.ts';

/** The only sign-in method stage runs accept: the user's own Claude subscription (ADR-0041). */
export const SUBSCRIPTION = 'claude.ai';

/** What `claude auth status` says, reduced to what the factory uses. */
export interface AuthStatus {
  readonly loggedIn: boolean;
  /** `claude.ai`, `none`, `api_key`, …; `unknown` when the output had no usable value. */
  readonly method: string;
  /**
   * The address of the signed-in account, only for the person's own screen: never logged,
   * stored, printed by the command line or sent to the hub.
   */
  readonly account?: string;
}

/** Reports the sign-in of the user's `claude`; never reads or stores credentials. */
export interface ClaudeAuth {
  status(signal: AbortSignal): Promise<AuthStatus>;
}

export interface FindClaudeOptions {
  readonly env: Env;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** True for an existing regular file; tests replace it. */
  readonly isFile?: (path: string) => boolean;
}

/**
 * The user's `claude`, by absolute path: `XYPE_CLAUDE_PATH`, then the native installer's
 * place, then absolute `PATH` entries. Relative entries are skipped so a `claude` in the
 * working folder (a worktree) is never picked; `.cmd`/`.bat` launchers are never returned.
 */
export function findClaude(options: FindClaudeOptions): string | undefined {
  const { env, home, platform } = options;
  const named = envValue(env, 'XYPE_CLAUDE_PATH');
  if (named !== undefined && named !== '') {
    const isFile = options.isFile ?? isRegularFile;
    if (!isAbsolute(named) || /\.(cmd|bat)$/i.test(named) || !isFile(named)) {
      throw new ClaudeAuthError('XYPE_CLAUDE_PATH must be the absolute path of the claude program');
    }
    return named;
  }
  const exe = platform === 'win32' ? 'claude.exe' : 'claude';
  return findProgram(exe, [join(home, '.local', 'bin'), ...pathDirs(env)], options.isFile);
}

const METHOD = /^[a-z0-9._-]{1,40}$/;

/** An address with nothing in it that could hide or pass for other words. */
const ACCOUNT =
  /^(?!.*\p{Default_Ignorable_Code_Point})[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}.-]{1,190}$/u;

/** Only the method and the account's address are read; organisation and the rest are not. */
function statusOf(stdout: string, loggedIn: boolean): AuthStatus {
  const unknown = { loggedIn, method: loggedIn ? 'unknown' : 'none' };
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    return unknown;
  }
  if (typeof value !== 'object' || value === null) return unknown;
  const { authMethod: method, email } = value as Readonly<Record<string, unknown>>;
  if (typeof method !== 'string' || !METHOD.test(method)) return unknown;
  const known = loggedIn && typeof email === 'string' && ACCOUNT.test(email);
  return { loggedIn, method, ...(known && { account: email }) };
}

/** The real adapter: `<claude> auth status` with the runner's environment. */
export class ClaudeCliAuth implements ClaudeAuth {
  readonly #executable: Executable;
  readonly #env: Record<string, string>;

  constructor(executable: Executable, env: Readonly<Record<string, string | undefined>>) {
    if (!isAbsolute(executable.file)) {
      throw new ClaudeAuthError('the claude executable must be given as an absolute path');
    }
    this.#executable = executable;
    this.#env = childEnv(env);
  }

  /** Runs in an empty folder, so no project's Claude Code settings take part. */
  async status(signal: AbortSignal): Promise<AuthStatus> {
    const dir = await mkdtemp(join(tmpdir(), 'xype-auth-'));
    try {
      return await this.#status(dir, signal);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  #status(cwd: string, signal: AbortSignal): Promise<AuthStatus> {
    const { file, args } = this.#executable;
    return new Promise((done, fail) => {
      const child = spawn(file, [...args, 'auth', 'status'], {
        cwd,
        env: this.#env,
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
        windowsHide: true,
        timeout: CLAUDE.statusTimeoutMs,
        signal,
      });
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        if (stdout.length < CLAUDE.maxStatusBytes) stdout += chunk;
      });
      child.once('error', () => {
        fail(new ClaudeAuthError('claude could not report its sign-in'));
      });
      child.once('close', (code) => {
        if (code === 0 || code === 1) {
          done(statusOf(stdout, code === 0));
        } else fail(new ClaudeAuthError('claude could not report its sign-in'));
      });
    });
  }
}

/** Refuses anything but a subscription sign-in: API-key mode stays off (ADR-0041). */
export function assertSubscription(status: AuthStatus): void {
  if (!status.loggedIn) {
    throw new ClaudeAuthError(
      'not signed in to Claude; sign in in the Factory panel, or run `xype-factory login`',
    );
  }
  if (status.method !== SUBSCRIPTION) {
    throw new ClaudeAuthError(
      `claude is signed in with "${status.method}"; XYPE runs stages only on your Claude ` +
        'subscription sign-in (claude.ai). API-key mode is off.',
    );
  }
}

export interface LoginPlace {
  /** In this terminal; otherwise only the browser shows anything. */
  readonly terminal: boolean;
  readonly signal: AbortSignal;
}

/**
 * Starts `claude auth login`. The sign-in happens in Anthropic's own flow, in the browser;
 * nothing is captured. Resolves with the exit code.
 */
export function startLogin(
  executable: Executable,
  env: Readonly<Record<string, string | undefined>>,
  { terminal, signal }: LoginPlace,
): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(executable.file, [...executable.args, 'auth', 'login'], {
      env: childEnv(env),
      // The input stays open, since an ended one could be taken for an answer.
      stdio: terminal ? 'inherit' : ['pipe', 'ignore', 'ignore'],
      shell: false,
      windowsHide: !terminal,
      // In a terminal, Ctrl+C reaches it anyway.
      ...(!terminal && { signal }),
    });
    child.once('error', () => {
      fail(new ClaudeAuthError(signal.aborted ? 'Stopped.' : 'claude could not start'));
    });
    child.once('close', (code) => {
      done(code ?? 1);
    });
  });
}
