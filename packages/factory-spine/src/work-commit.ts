import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { GitError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { git, gitValue } from '#spine/git.ts';

const DEVICE_NAME = /^(?:nul|con|prn|aux|com\d|lpt\d)$/i;

/** The author of the spine's own commits; no person's identity and no signing. */
const IDENTITY = [
  '-c',
  'user.name=XYPE factory',
  '-c',
  'user.email=factory@xype.invalid',
  '-c',
  'commit.gpgsign=false',
];

/** A file by its path in the project, with `/`. */
export interface ProjectFile {
  readonly path: string;
  readonly text: string;
}

/**
 * One commit on `base` with everything `head` holds: what was reviewed, without the steps
 * in between, which nobody read. The same input gives the same commit, so a repeated push
 * changes nothing. Only the object is made; no branch moves.
 */
export async function singleCommit(
  root: string,
  range: { readonly base: string; readonly head: string },
  message: string,
): Promise<string> {
  const date = await gitValue(root, [
    'show',
    '-s',
    '--no-show-signature',
    '--format=%cI',
    range.head,
  ]);
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  const args = ['commit-tree', `${range.head}^{tree}`, '-p', range.base, '-m', message];
  return (await git(root, [...IDENTITY, ...args], { env })).stdout.trim();
}

const listed = (stdout: string): string[] => stdout.split('\0').filter((path) => path !== '');

/**
 * Commits everything in the worktree `dir` after writing `files` over whatever is there, so
 * the approved files are always committed as approved, also when the project ignores them.
 * False when nothing changed. What a stage left that would make git run or read something
 * outside the project (a nested repository, a linked folder) is refused.
 */
export async function commitWork(
  dir: string,
  files: readonly ProjectFile[],
  message: string,
): Promise<boolean> {
  for (const file of files) await writeInside(dir, file);
  await freshIndex(dir);
  await checkUntracked(dir);
  await git(dir, ['add', '-A']);
  if (files.length > 0) await git(dir, ['add', '-f', '--', ...files.map((f) => f.path)]);
  const names = ['diff', '--cached', '--name-only', '--no-renames', '-z'];
  const staged = listed((await git(dir, names)).stdout);
  const [link] = await linkedFolders(dir, staged);
  if (link !== undefined) throw new UnsafePathError(link);
  if (staged.length > 0) await git(dir, [...IDENTITY, 'commit', '-q', '-m', message]);
  for (const file of files) {
    const blob = ['cat-file', 'blob', `HEAD:${file.path}`];
    if ((await git(dir, blob, { okCodes: [128] })).stdout !== file.text) {
      throw new GitError('an approved file was not committed as approved');
    }
  }
  return staged.length > 0;
}

/**
 * An index that says what HEAD says. A stage may have staged something, hidden a file from
 * `add` (skip-worktree) or been stopped inside a git call, which leaves a lock; no process
 * of a stage runs any more when the spine gets here.
 */
export async function freshIndex(dir: string): Promise<void> {
  const lock = ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock'];
  await rm(await gitValue(dir, lock), { force: true });
  await git(dir, ['read-tree', 'HEAD']);
}

/**
 * Refuses repositories inside the worktree: `git add` would run git in them, with their own
 * config. On Windows it also deletes files named like a device: Git Bash makes one for
 * `> nul`, and git can then add nothing at all.
 */
async function checkUntracked(dir: string): Promise<void> {
  const files = await git(dir, ['ls-files', '-s', '-z']);
  for (const entry of listed(files.stdout).filter((line) => line.startsWith('160000 '))) {
    const path = join(dir, entry.slice(entry.indexOf('\t') + 1), '.git');
    if ((await lstatIfAny(path)) !== undefined) throw new GitError('a nested repository is there');
  }
  const others = await git(dir, ['ls-files', '-o', '-z', '--exclude-standard']);
  for (const path of listed(others.stdout)) {
    if (path.endsWith('/')) throw new GitError('a nested repository is there');
    if (process.platform === 'win32' && DEVICE_NAME.test(basename(path))) {
      // Only the `\\?\` form reaches the file instead of the device.
      await rm(`\\\\?\\${join(dir, dirname(path))}\\${basename(path)}`, { force: true });
    }
  }
}

/**
 * The folders of `paths` that are links, the outermost only: git may read and write through
 * one (a Windows junction), so files from elsewhere could be committed or overwritten.
 */
export async function linkedFolders(dir: string, paths: readonly string[]): Promise<string[]> {
  const folders = new Set<string>();
  for (const path of paths) {
    for (let up = dirname(path); up !== '.' && !folders.has(up); up = dirname(up)) folders.add(up);
  }
  const linked: string[] = [];
  for (const folder of [...folders].sort((a, b) => a.length - b.length)) {
    const path = join(dir, folder);
    if (linked.some((outer) => path.startsWith(join(outer, '/')))) continue;
    if ((await lstatIfAny(path))?.isSymbolicLink() === true) linked.push(path);
  }
  return linked;
}

/** Writes a file below `root`, never through a link a stage may have put on the way. */
async function writeInside(root: string, file: ProjectFile): Promise<void> {
  const parts = file.path.split('/');
  const name = parts.pop() ?? '';
  let dir = root;
  for (const part of parts) {
    dir = join(dir, part);
    const info = await lstatIfAny(dir);
    if (info === undefined) await mkdir(dir);
    else if (info.isSymbolicLink() || !info.isDirectory()) throw new UnsafePathError(dir);
  }
  const path = join(dir, name);
  await rm(path, { recursive: true, force: true });
  await writeFile(path, file.text, { flag: 'wx' });
}
