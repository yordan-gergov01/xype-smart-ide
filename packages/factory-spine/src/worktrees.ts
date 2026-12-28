import { createHash } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { GitError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, git, gitValue } from '#spine/git.ts';
import { addedLines, type ChangedLines } from '#spine/escape-hatches.ts';
import type { ProjectCode } from '#spine/import-graph.ts';
import { assertJobId } from '#spine/job.ts';
import {
  commitWork,
  filesOf,
  freshIndex,
  linkedFolders,
  singleCommit,
  type CommitRules,
  type FileRange,
  type KeptFile,
} from '#spine/work-commit.ts';
import { projectCode } from '#spine/project-code.ts';

/** The folders the spine and agents exchange files through; git never tracks them. */
export const EXCHANGE_DIRS = ['.xype-in', '.xype-out'] as const;

/** Ends a diff that was cut. */
export const DIFF_CUT = '[the diff was cut here]\n';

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
  /** Names the project's own folders under the XYPE home. */
  readonly key: string;

  /** `root` is the project (links resolved); `xypeHome` holds `worktrees/`. */
  private constructor(root: string, xypeHome: string) {
    this.#root = root;
    const name = basename(root).replace(/[^A-Za-z0-9._-]/g, '_') || 'project';
    const hash = createHash('sha256').update(root).digest('hex').slice(0, 8);
    this.key = `${name}-${hash}`;
    this.#base = join(xypeHome, 'worktrees', this.key);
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

  /** Where the job's worktree is or will be. */
  place(jobId: string): Worktree {
    const id = assertJobId(jobId);
    return { path: join(this.#base, id), branch: `factory/${id}` };
  }

  /** The file of the job's StepRecord. */
  recordPath(jobId: string): string {
    return join(this.#base, `${assertJobId(jobId)}.step.json`);
  }

  /** The jobs with a StepRecord: their last step was cut off, unless they run now. */
  async recorded(): Promise<string[]> {
    if ((await lstatIfAny(this.#base)) === undefined) return [];
    const names = await readdir(this.#base);
    return names.flatMap((name) => /^(issue-\d+)\.step\.json$/.exec(name)?.[1] ?? []);
  }

  /** The job's worktree, created from `baseSha` (or its existing branch) when missing. */
  async ensure(jobId: string, baseSha: string): Promise<Worktree> {
    const { path, branch } = this.place(jobId);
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
      git(tree.path, [
        'status',
        '--porcelain',
        '-z',
        '--untracked-files=all',
        // Never runs git inside a repository a stage made.
        '--ignore-submodules=all',
      ]),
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

  /**
   * The branch's diff against `baseSha`, cut to `maxChars` (with a note when cut). Like
   * `additions` it runs in the project: git takes `.gitattributes`, which can hide a file as
   * binary, from the folder it runs in.
   */
  async diff(tree: Worktree, baseSha: string, maxChars: number): Promise<string> {
    const args = [
      'diff',
      '--no-textconv',
      '--no-renames',
      '--no-color',
      '--no-ext-diff',
      checkedSha(baseSha),
      await this.head(tree),
    ];
    const { stdout } = await git(this.#root, args);
    if (stdout.length <= maxChars) return stdout;
    return `${stdout.slice(0, maxChars)}\n${DIFF_CUT}`;
  }

  /** Puts the branch and the worktree back to `sha`; installed dependencies always stay. */
  async resetTo(tree: Worktree, sha: string, { ignored = false } = {}): Promise<void> {
    const paths = [sha, await this.head(tree)].map((commit) => this.pathsAtBase(commit));
    for (const link of await linkedFolders(tree.path, (await Promise.all(paths)).flat())) {
      await rm(link, { recursive: true, force: true });
    }
    await freshIndex(tree.path);
    await git(tree.path, ['reset', '-q', '--hard', checkedSha(sha)]);
    const all = ['-x', ...DEPENDENCIES.flatMap((name) => ['-e', name])];
    await git(tree.path, ['clean', '-ffdq', ...(ignored ? all : [])]);
  }

  /** The lines the branch adds, by path, and the files it deletes, since `baseSha`. */
  async additions(tree: Worktree, baseSha: string): Promise<ChangedLines> {
    // `--text`: a NUL character must not hide a file as binary.
    const flags = ['--text', '--no-renames', '--no-textconv', '--no-ext-diff', '--no-color'];
    const range = [checkedSha(baseSha), await this.head(tree)];
    const quiet = ['-c', 'core.quotePath=false'];
    const diff = await git(this.#root, [...quiet, 'diff', '-U0', ...flags, ...range]);
    const gone = ['diff', '--name-only', '--diff-filter=D', '-z', ...flags, ...range];
    const { stdout } = await git(this.#root, gone);
    return {
      added: addedLines(diff.stdout),
      removed: addedLines(diff.stdout, '-'),
      deleted: stdout.split('\0').filter((path) => path !== ''),
    };
  }

  /** Paths that changed from `from` to `to` or the branch's head; a rename is two. */
  async changedPaths(tree: Worktree, from: string, to?: string): Promise<string[]> {
    const until = to === undefined ? 'HEAD' : checkedSha(to);
    const args = ['diff', '--name-only', '--no-renames', '-z', checkedSha(from), until];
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

  /** What the base's files import; undefined when git cannot say (too much code, a timeout). */
  async codeAtBase(baseSha: string, signal: AbortSignal): Promise<ProjectCode | undefined> {
    try {
      const paths = await this.pathsAtBase(baseSha);
      return await projectCode(this.#root, checkedSha(baseSha), paths, signal);
    } catch (error) {
      if (error instanceof GitError) return undefined;
      throw error;
    }
  }

  /** Every file of the base, with `/`. */
  async pathsAtBase(baseSha: string): Promise<string[]> {
    const args = ['ls-tree', '-r', '--name-only', '-z', checkedSha(baseSha)];
    return (await git(this.#root, args)).stdout.split('\0').filter((path) => path !== '');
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

  /** Removes the job's worktree and step record; the branch stays for the pull request. */
  async remove(jobId: string): Promise<void> {
    const path = join(this.#base, assertJobId(jobId));
    for (const folder of [path, this.#gatePath(jobId)]) {
      if ((await lstatIfAny(folder)) !== undefined) await this.#delete(folder);
    }
    await rm(this.recordPath(jobId), { force: true });
  }

  /**
   * A clean checkout of `sha` next to the job's worktree, for the gate: nothing the builder
   * left uncommitted or ignored (`node_modules`, build output) can help the checks pass.
   */
  async checkout(jobId: string, sha: string): Promise<string> {
    const path = this.#gatePath(jobId);
    await this.#delete(path);
    await git(this.#root, ['worktree', 'add', '-q', '--detach', path, checkedSha(sha)]);
    return path;
  }

  /** A clean checkout of `sha` for a trial of the checks, outside any job. */
  async trialCheckout(sha: string): Promise<string> {
    await this.dropTrial();
    const { path } = this.trial;
    await git(this.#root, ['worktree', 'add', '-q', '--detach', path, checkedSha(sha)]);
    return path;
  }

  dropTrial(): Promise<void> {
    return this.#delete(this.trial.path);
  }

  /** Where a trial of the checks works and what it leaves, next to the jobs' worktrees. */
  get trial(): Readonly<Record<'path' | 'lock' | 'record' | 'hold', string>> {
    const at = (name: string): string => join(this.#base, `trial.${name}`);
    return { path: at('gate'), lock: at('lock'), record: at('step.json'), hold: at('hold.txt') };
  }

  async prepareTrial(): Promise<void> {
    await mkdir(this.#base, { recursive: true });
  }

  async dropCheckout(jobId: string): Promise<void> {
    await this.#delete(this.#gatePath(jobId));
  }

  #gatePath(jobId: string): string {
    return join(this.#base, `${assertJobId(jobId)}.gate`);
  }

  /** Deletes a worktree folder without entering links, then forgets it. */
  async #delete(path: string): Promise<void> {
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    await git(this.#root, ['worktree', 'prune']);
  }

  /** Commits everything in the worktree under `rules`; false when nothing changed (work-commit.ts). */
  async commitAll(
    tree: Worktree,
    message: string,
    { keep = [], only }: CommitRules<FileRange> = {},
  ): Promise<boolean> {
    const files: KeptFile[] = [];
    for (const { from, to } of keep)
      files.push(...(await filesOf(this.#root, checkedSha(from), checkedSha(to))));
    return commitWork(tree.path, message, { keep: files, ...(only && { only }) });
  }

  /** The files of `head` as one commit on the base, for the pull request (work-commit.ts). */
  async squash(head: string, baseSha: string, message: string): Promise<string> {
    const range = { base: checkedSha(baseSha), head: checkedSha(head) };
    return checkedSha(await singleCommit(this.#root, range, message));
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

/** Folders of installed libraries, slow to make again and never the project's own code. */
const DEPENDENCIES = ['node_modules', '.venv', 'venv', 'vendor'];

function checkedSha(value: string): string {
  if (!SHA.test(value)) throw new GitError('not a full commit id');
  return value;
}
