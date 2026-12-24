import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Executable } from '#spine/claude-process-runner.ts';
import type { PushRequest } from '#spine/code-host.ts';
import { CodeHostError, GitError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, git, type GitOptions } from '#spine/git.ts';

const TIMEOUT_MS = 5 * 60_000;

const quoted = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * Git asks `gh` for the sign-in itself; the spine never sees it. The empty value first
 * drops any other helper.
 */
export function ghCredentials({ file, args }: Executable): readonly string[] {
  const command = [file, ...args].map(quoted).join(' ');
  return ['-c', 'credential.helper=', '-c', `credential.helper=!${command} auth git-credential`];
}

export interface PushTarget {
  readonly url: string;
  readonly credentials: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

/** An empty repository that borrows the project's objects and nothing else. */
async function borrow(dir: string, repository: string): Promise<void> {
  await git(dir, ['init', '-q', '--bare', '--template=']);
  const common = await commonGitDir(repository);
  await writeFile(join(dir, 'objects', 'info', 'alternates'), `${common}/objects\n`);
  // A shallow clone's list of commits whose parents it does not have.
  const shallow = join(common, 'shallow');
  if ((await lstatIfAny(shallow))?.isFile() === true) await copyFile(shallow, join(dir, 'shallow'));
}

/** Runs a git step; its failure becomes `problem`, never git's own text. */
async function step<T>(work: Promise<T>, problem: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof GitError) throw new CodeHostError(problem);
    throw error;
  }
}

/**
 * Pushes one commit to one branch from an empty temporary repository that borrows the
 * project's objects. No config, hook or remote of the project takes part, so nothing a stage
 * could have changed there can send the work or the sign-in anywhere else.
 */
export async function pushCommit(
  { repository, sha, branch, known }: PushRequest,
  { url, credentials, env }: PushTarget,
  signal: AbortSignal,
): Promise<void> {
  const ref = `refs/heads/${branch}`;
  const options: GitOptions = { env, signal, timeoutMs: TIMEOUT_MS };
  const dir = await mkdtemp(join(tmpdir(), 'xype-push-'));
  try {
    await step(borrow(dir, repository), `${branch} could not be prepared for the push`);
    const { stdout } = await step(
      git(dir, [...credentials, 'ls-remote', url, ref], options),
      'git could not reach the code host (offline, or gh is not signed in)',
    );
    const there = /^([0-9a-f]{40})\t/.exec(stdout)?.[1];
    if (there === sha) return;
    if (there !== undefined && !known.includes(there)) {
      throw new CodeHostError(`${branch} holds commits the factory did not push; look at it first`);
    }
    // The lease makes the check above hold until the push lands.
    const lease = `--force-with-lease=${ref}:${there ?? ''}`;
    const flags = ['-q', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', lease];
    await step(
      git(dir, [...credentials, 'push', ...flags, url, `${sha}:${ref}`], options),
      `the code host refused the push of ${branch}: no write access, a rule of the repository, ` +
        'a secret it found, or a change under .github/workflows (needs ' +
        '`gh auth refresh -s workflow`)',
    );
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
