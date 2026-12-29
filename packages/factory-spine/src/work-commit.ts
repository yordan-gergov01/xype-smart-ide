import { rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { DOCUMENTS, PROGRAMS } from 'xype-config';

import { DocumentRefusedError, GitError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { git, gitValue } from '#spine/git.ts';
import { oneLine } from '#spine/reach.ts';
import { CODE } from '#spine/test-paths.ts';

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

/** What changed between two commits. */
export interface FileRange {
  readonly from: string;
  readonly to: string;
}

/** A file as a commit holds it, by its path with `/`; without `blob` it is not there. */
export interface KeptFile {
  readonly path: string;
  readonly mode: string;
  readonly blob?: string;
}

/** What a commit of a stage's work must hold, and what it may touch. */
export interface CommitRules<Kept> {
  /** Files that are committed as given, whatever the stage did to them. */
  readonly keep?: readonly Kept[];
  /** Any changed file this refuses makes the work refused. */
  readonly only?: (path: string) => boolean;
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

/** What `git diff --raw` with these arguments lists, each file as the newer side holds it. */
async function rawDiff(dir: string, args: readonly string[]): Promise<KeptFile[]> {
  const flags = ['diff', '--raw', '--no-abbrev', '--no-renames', '-z'];
  const fields = listed((await git(dir, [...flags, ...args])).stdout);
  const files: KeptFile[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode = '', , blob = ''] = (fields[i] ?? '').split(' ');
    const path = fields[i + 1] ?? '';
    files.push(mode === GONE ? { path, mode } : { path, mode, blob });
  }
  return files;
}

const GONE = '000000';

/** The files that changed in a range, as its last commit holds them. */
export const filesOf = (root: string, from: string, to: string): Promise<KeptFile[]> =>
  rawDiff(root, [from, to]);

async function inParts(
  dir: string,
  command: readonly string[],
  args: readonly (readonly string[])[],
): Promise<void> {
  for (let i = 0; i < args.length; i += PROGRAMS.pathsPerCall)
    await git(dir, [...command, ...args.slice(i, i + PROGRAMS.pathsPerCall).flat()]);
}

const here = (files: readonly KeptFile[]): string[][] =>
  files.filter((file) => file.blob !== undefined).map((file) => [file.path]);
const gone = (files: readonly KeptFile[]): string[][] =>
  files.filter((file) => file.blob === undefined).map((file) => [file.path]);

/**
 * What else in the index stands in a kept file's way: the same name in another letter case,
 * where the file system cannot hold both, and a folder where the file was.
 */
async function inTheWay(dir: string, files: readonly KeptFile[]): Promise<string[][]> {
  if (files.length === 0) return [];
  const kept = new Set(files.map((file) => file.path));
  const config = ['config', '--type=bool', 'core.ignorecase'];
  const oneCase = (await git(dir, config, { okCodes: [1] })).stdout.trim() === 'true';
  const lower = new Set(here(oneCase ? files : []).map(([path = '']) => path.toLowerCase()));
  const folders = gone(files).map(([path = '']) => `${path}/`);
  return listed((await git(dir, ['ls-files', '-z'])).stdout)
    .filter((path) => !kept.has(path))
    .filter((path) => lower.has(path.toLowerCase()) || folders.some((f) => path.startsWith(f)))
    .map((path) => [path]);
}

/** Puts the kept files into the index straight from their commit, past any ignore rule. */
async function stageKept(dir: string, files: readonly KeptFile[]): Promise<void> {
  await inParts(
    dir,
    ['update-index', '--force-remove', '--'],
    [...gone(files), ...(await inTheWay(dir, files))],
  );
  const infos = files.flatMap(({ path, mode, blob }) =>
    blob === undefined ? [] : [['--cacheinfo', `${mode},${blob},${path}`]],
  );
  await inParts(dir, ['update-index', '--add', '--replace'], infos);
}

/** Makes the kept files in the worktree what the index says. */
async function restoreKept(dir: string, files: readonly KeptFile[]): Promise<void> {
  for (const [path = ''] of gone(files)) {
    // `force` does not cover a file in the place of the folder the path is in.
    const there = await lstatIfAny(join(dir, path));
    if (there !== undefined) await rm(join(dir, path), { recursive: true, force: true });
  }
  await inParts(dir, ['checkout-index', '-f', '-u', '--'], here(files));
}

/** Links and nested repositories are no files a stage with rules may add. */
const PLAIN_FILE = new Set(['100644', '100755', GONE]);

/** Tells the agent which files it may not touch, so its next try can leave them alone. */
async function refuseOthers(
  dir: string,
  staged: readonly KeptFile[],
  only: (path: string) => boolean,
): Promise<void> {
  const name = (paths: readonly string[]): string => {
    const more =
      paths.length > DOCUMENTS.maxRefusedNamed
        ? ` and ${String(paths.length - DOCUMENTS.maxRefusedNamed)} more`
        : '';
    return `${paths.slice(0, DOCUMENTS.maxRefusedNamed).map(oneLine).join(', ')}${more}`;
  };
  const others = staged.filter(({ path, mode }) => !only(path) || !PLAIN_FILE.has(mode));
  if (others.length > 0) {
    const named = name(others.map(({ path }) => path));
    throw new DocumentRefusedError(
      `the agent changed files that are not tests: ${named}; undo that`,
    );
  }
  // `--directory` names an ignored folder once: installed libraries bring tests of their own.
  const args = ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'];
  const ignored = listed((await git(dir, args)).stdout).filter(
    (path) => CODE.test(path) && only(path),
  );
  if (ignored.length > 0) {
    throw new DocumentRefusedError(
      `the project's ignore rules leave out the agent's ${name(ignored)}; use another name`,
    );
  }
}

/**
 * Commits everything in the worktree `dir`; false when nothing changed. The files to keep are
 * committed exactly as given, also when a stage changed, deleted or ignored them. What a stage
 * left that would make git run or read something outside the project (a nested repository, a
 * linked folder) is refused.
 */
export async function commitWork(
  dir: string,
  message: string,
  { keep = [], only }: CommitRules<KeptFile> = {},
): Promise<boolean> {
  const kept = keep.map((file) => file.path);
  const refuseLinks = async (paths: readonly string[]): Promise<void> => {
    const [link] = await linkedFolders(dir, paths);
    if (link !== undefined) throw new UnsafePathError(link);
  };
  await refuseLinks(kept);
  await freshIndex(dir);
  await checkUntracked(dir);
  await git(dir, ['add', '-A']);
  await stageKept(dir, keep);
  const staged = await rawDiff(dir, ['--cached']);
  await refuseLinks(staged.map((file) => file.path));
  if (only !== undefined) await refuseOthers(dir, staged, only);
  if (staged.length > 0) await git(dir, [...IDENTITY, 'commit', '-q', '-m', message]);
  await restoreKept(dir, keep);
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
export async function checkUntracked(dir: string): Promise<void> {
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
