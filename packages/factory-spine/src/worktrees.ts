import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { GitError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, git, gitValue } from '#spine/git.ts';
import { assertJobId } from '#spine/job.ts';

/** The folders the spine and agents exchange files through; git never tracks them. */
export const EXCHANGE_DIRS = ['.xype-in', '.xype-out'] as const;

const SHA = /^[0-9a-f]{40}$/;

export interface Worktree {
  readonly path: string;
  readonly branch: string;
}

/** What the spine checks after every agent run and gate. */
export interface TreeState {
  readonly head: string;
  /** HEAD is the job's branch (not detached or another), as the project itself sees it. */
  readonly onBranch: boolean;
  /** No staged, changed or untracked files outside the exchange folders. */
  readonly clean: boolean;
}

/**
 * The spine's worktrees: one per job, on `factory/<id>`, outside the project so agents never
 * work next to `.factory/jobs` (brief §4.5). Tested against real git in temporary
 * repositories; it has no fake because every orchestrator test needs real commits.
 */
export class Worktrees {
  readonly #root: string;
  readonly #base: string;

  /** `root` is the project (links resolved); `xypeHome` holds `worktrees/`. */
  private constructor(root: string, xypeHome: string) {
    this.#root = root;
    const name = basename(root).replace(/[^A-Za-z0-9._-]/g, '_') || 'project';
    const hash = createHash('sha256').update(root).digest('hex').slice(0, 8);
    this.#base = join(xypeHome, 'worktrees', `${name}-${hash}`);
  }

  /** The project folder, links resolved. */
  get root(): string {
    return this.#root;
  }

  static async open(root: string, xypeHome: string): Promise<Worktrees> {
    return new Worktrees(await realpath(root), resolve(xypeHome));
  }

  /** The project's current commit: a new job's base. */
  async projectHead(): Promise<string> {
    return checkedSha(await gitValue(this.#root, ['rev-parse', '--verify', 'HEAD^{commit}']));
  }

  /** The job's worktree, created from `baseSha` (or its existing branch) when missing. */
  async ensure(jobId: string, baseSha: string): Promise<Worktree> {
    const id = assertJobId(jobId);
    const path = join(this.#base, id);
    const branch = `factory/${id}`;
    await this.#exclude();
    const info = await lstatIfAny(path);
    if (info !== undefined) {
      if (info.isSymbolicLink() || !info.isDirectory()) throw new UnsafePathError(path);
      await this.#checkExisting(path, branch);
      return { path, branch };
    }
    await mkdir(dirname(path), { recursive: true });
    // A worktree folder deleted by hand stays registered until pruned.
    await git(this.#root, ['worktree', 'prune']);
    const known = await git(
      this.#root,
      ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`],
      {
        okCodes: [1],
      },
    );
    const add =
      known.code === 0
        ? ['worktree', 'add', path, branch]
        : ['worktree', 'add', '-b', branch, path, checkedSha(baseSha)];
    await git(this.#root, add);
    return { path, branch };
  }

  /** The worktree's current commit. */
  async head(tree: Worktree): Promise<string> {
    return checkedSha(await gitValue(tree.path, ['rev-parse', '--verify', 'HEAD^{commit}']));
  }

  async state(tree: Worktree): Promise<TreeState> {
    const [head, ref, status, branch] = await Promise.all([
      this.head(tree),
      git(tree.path, ['symbolic-ref', '--quiet', 'HEAD'], { okCodes: [1] }),
      git(tree.path, ['status', '--porcelain', '-z', '--untracked-files=all']),
      // Read from the project, not through the worktree's own `.git` link, which a
      // stage could point at another repository.
      git(this.#root, ['rev-parse', '--verify', '--quiet', `refs/heads/${tree.branch}`], {
        okCodes: [1],
      }),
    ]);
    return {
      head,
      onBranch: ref.stdout.trim() === `refs/heads/${tree.branch}` && branch.stdout.trim() === head,
      clean: status.stdout === '',
    };
  }

  /** True when the branch still contains `baseSha` (it was not reset or rebased away). */
  async containsBase(tree: Worktree, baseSha: string): Promise<boolean> {
    const args = ['merge-base', '--is-ancestor', checkedSha(baseSha), 'HEAD'];
    return (await git(tree.path, args, { okCodes: [1] })).code === 0;
  }

  /** The branch's diff against `baseSha`, cut to `maxChars` (with a note when cut). */
  async diff(tree: Worktree, baseSha: string, maxChars: number): Promise<string> {
    const args = [
      'diff',
      '--no-textconv',
      '--no-renames',
      '--no-color',
      '--no-ext-diff',
      checkedSha(baseSha),
      'HEAD',
    ];
    const { stdout } = await git(tree.path, args);
    if (stdout.length <= maxChars) return stdout;
    return `${stdout.slice(0, maxChars)}\n[diff cut at ${String(maxChars)} characters]\n`;
  }

  /**
   * Puts the worktree back to its HEAD after the checks ran: tracked changes undone and
   * untracked files removed (ignored and excluded files stay), so build output never
   * counts as the builder's work.
   */
  async resetToHead(tree: Worktree): Promise<void> {
    await git(tree.path, ['reset', '-q', '--hard', 'HEAD']);
    await git(tree.path, ['clean', '-fdq']);
  }

  /** Paths the branch changed since `baseSha`, with `/`; renames count as delete and add. */
  async changedPaths(tree: Worktree, baseSha: string): Promise<string[]> {
    const args = ['diff', '--name-only', '--no-renames', '-z', checkedSha(baseSha), 'HEAD'];
    const { stdout } = await git(tree.path, args);
    return stdout.split('\0').filter((path) => path !== '');
  }

  /** A committed file of the base, or undefined when the base has no such file. */
  async readAtBase(baseSha: string, file: string): Promise<string | undefined> {
    const spec = `${checkedSha(baseSha)}:${file}`;
    const exists = await git(this.#root, ['cat-file', '-e', spec], { okCodes: [1, 128] });
    if (exists.code !== 0) return undefined;
    return (await git(this.#root, ['show', spec])).stdout;
  }

  /** Names of the files directly in a folder of the base (none when it has no such folder). */
  async listAtBase(baseSha: string, folder: string): Promise<string[]> {
    const { stdout } = await git(this.#root, [
      'ls-tree',
      '--name-only',
      '-z',
      checkedSha(baseSha),
      `${folder}/`,
    ]);
    return stdout
      .split('\0')
      .filter((path) => path !== '')
      .map((path) => basename(path));
  }

  /** Removes the job's worktree; the branch stays for the pull request. */
  async remove(jobId: string): Promise<void> {
    const path = join(this.#base, assertJobId(jobId));
    if ((await lstatIfAny(path)) === undefined) return;
    await git(this.#root, ['worktree', 'remove', '--force', path]);
  }

  /** A folder at the job's place must be this project's worktree on the job's branch. */
  async #checkExisting(path: string, branch: string): Promise<void> {
    const [common, mine, head] = await Promise.all([
      commonGitDir(path),
      commonGitDir(this.#root),
      gitValue(path, ['symbolic-ref', '--quiet', 'HEAD']),
    ]);
    if ((await realpath(common)) !== (await realpath(mine)) || head !== `refs/heads/${branch}`) {
      throw new GitError(`the folder for ${branch} is not this project's worktree on that branch`);
    }
  }

  /** Adds the exchange folders to the common `info/exclude` once, so `git add -A` skips them. */
  async #exclude(): Promise<void> {
    const common = await commonGitDir(this.#root);
    const file = join(common, 'info', 'exclude');
    const info = await lstatIfAny(file);
    if (info !== undefined && (info.isSymbolicLink() || !info.isFile())) {
      throw new UnsafePathError(file);
    }
    const text = info === undefined ? '' : await readFile(file, 'utf8');
    const lines = new Set(text.split(/\r?\n/).map((line) => line.trim()));
    // No trailing slash: a file or link with the exchange name is excluded too.
    const missing = EXCHANGE_DIRS.map((dir) => `/${dir}`).filter((line) => !lines.has(line));
    if (missing.length === 0) return;
    await mkdir(dirname(file), { recursive: true });
    const lead = text === '' || text.endsWith('\n') ? '' : '\n';
    await appendFile(file, `${lead}# XYPE factory exchange folders\n${missing.join('\n')}\n`);
  }
}

function checkedSha(value: string): string {
  if (!SHA.test(value)) throw new GitError('not a full commit id');
  return value;
}
