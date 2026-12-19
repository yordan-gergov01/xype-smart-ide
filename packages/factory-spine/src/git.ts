import { execFile } from 'node:child_process';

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

/**
 * The caller's environment without `GIT_*` variables, so none of them (`GIT_DIR`,
 * `GIT_WORK_TREE`, `GIT_INDEX_FILE`, …) can point a spine command at another repository.
 */
function gitEnv(): Record<string, string> {
  const out: Record<string, string> = { GIT_TERMINAL_PROMPT: '0' };
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.toUpperCase().startsWith('GIT_')) out[name] = value;
  }
  return out;
}

export interface GitOptions {
  /** Exit codes that are answers, not failures (for example 1 from `cat-file -e`). */
  readonly okCodes?: readonly number[];
}

export interface GitOutcome {
  readonly code: number;
  readonly stdout: string;
}

/**
 * Runs `git -C <dir> <args>`. Errors name the git step only; output and paths are never
 * put in the message. Hooks and fsmonitor are left alone until slice 4.0b.
 */
export function git(
  dir: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<GitOutcome> {
  const ok = new Set([0, ...(options.okCodes ?? [])]);
  const program = gitProgram();
  return new Promise((done, fail) => {
    execFile(
      program,
      ['-C', dir, ...args],
      { env: gitEnv(), maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : -1;
        if (ok.has(code)) done({ code, stdout });
        else fail(new GitError(`git ${args[0] ?? ''} failed`));
      },
    );
  });
}

/** `git … | trim`, for commands that print one value. */
export async function gitValue(dir: string, args: readonly string[]): Promise<string> {
  return (await git(dir, args)).stdout.trim();
}
