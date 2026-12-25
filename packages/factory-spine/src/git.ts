import { execFile } from 'node:child_process';
import { devNull } from 'node:os';

import { GitError } from '#spine/errors.ts';
import { findProgram, pathDirs } from '#spine/find-program.ts';

const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;

let gitFile: string | undefined;

/**
 * `git` by absolute path from absolute `PATH` entries, found once. A bare `git` would let
 * Windows pick a `git.exe` from the current folder first.
 */
function gitProgram(): string {
  gitFile ??= findProgram(process.platform === 'win32' ? 'git.exe' : 'git', pathDirs(process.env));
  if (gitFile === undefined) throw new GitError('git was not found on PATH');
  return gitFile;
}

const WITHHELD = /^(?:GIT|GH|GITHUB|ANTHROPIC|CLAUDE|XYPE_HUB)_/i;

/**
 * The caller's environment without code-host, hub and Claude variables, which no local git call
 * needs, and without `GIT_*` ones, so none of them (`GIT_DIR`,
 * `GIT_WORK_TREE`, `GIT_INDEX_FILE`, …) can point a spine command at another repository;
 * and without system and user-level git config, which a stage's shell could write
 * (filters, `core.attributesFile`) to run code through the spine's own git calls.
 */
function gitEnv(): Record<string, string> {
  const out: Record<string, string> = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    // Git for Windows cannot open `\\.\nul` as a config file, but reads `NUL` as empty.
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : devNull,
  };
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !WITHHELD.test(name) && !(name in out)) {
      out[name] = value;
    }
  }
  return out;
}

/**
 * Set on every spine git call, before the command: a folder that cannot hold hooks, so no
 * hook a stage may have planted in the shared git folder runs with the spine's rights; no
 * file-system monitor program; on Windows long paths (job worktrees sit deep), and commits
 * with LF even when the user's own git, which agents use, writes CRLF into the worktree.
 */
const SAFE_GIT_CONFIG: readonly string[] = [
  '-c',
  `core.hooksPath=${devNull}`,
  '-c',
  'core.fsmonitor=false',
  ...(process.platform === 'win32'
    ? ['-c', 'core.longpaths=true', '-c', 'core.autocrlf=input']
    : []),
];

export interface GitOptions {
  /** Exit codes that are answers, not failures (for example 1 from `cat-file -e`). */
  readonly okCodes?: readonly number[];
  /** Set for this call only, over the spine's own environment. */
  readonly env?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface GitOutcome {
  readonly code: number;
  readonly stdout: string;
}

/**
 * Runs `git <SAFE_GIT_CONFIG> -C <dir> <args>`. Errors name the git step only; output and
 * paths are never put in the message.
 */
export function git(
  dir: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<GitOutcome> {
  const ok = new Set([0, ...(options.okCodes ?? [])]);
  const program = gitProgram();
  const { signal, timeoutMs: timeout = 0 } = options;
  const env = { ...gitEnv(), ...options.env };
  const limits = { maxBuffer: MAX_OUTPUT_BYTES, timeout, ...(signal && { signal }) };
  return new Promise((done, fail) => {
    execFile(
      program,
      [...SAFE_GIT_CONFIG, '-C', dir, ...args],
      { ...limits, env, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : -1;
        if (ok.has(code)) done({ code, stdout });
        else fail(new GitError(`git ${args[0] ?? ''} failed`));
      },
    );
  });
}

/** The shared git folder of a repository or worktree, as an absolute path. */
export function commonGitDir(dir: string): Promise<string> {
  return gitValue(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
}

/** `git … | trim`, for commands that print one value. */
export async function gitValue(dir: string, args: readonly string[]): Promise<string> {
  return (await git(dir, args)).stdout.trim();
}
