import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { DOCUMENTS } from 'xype-config';

import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, gitValue } from '#spine/git.ts';

/** Digests of everything a stage must not change, by name; names only, never content. */
export type IntegritySnapshot = ReadonlyMap<string, string>;

/** Job-folder files the spine itself rewrites during any step, and the run's own lock. */
const ALWAYS_WRITTEN = new Set(['runs.jsonl', 'run.lock', 'run.lock.guard', 'activity.jsonl']);
/**
 * What of the shared git folder is watched: what makes git run code or changes what it
 * reads. Not `info/refs` or `objects/info/packs`, which `git gc` rewrites on its own.
 */
const WATCHED_GIT = [
  'hooks',
  'config',
  'config.worktree',
  'HEAD',
  'shallow',
  'info/exclude',
  'info/attributes',
  'info/sparse-checkout',
  'info/grafts',
  'objects/info/alternates',
];
/** Refs others move during a run (an editor's auto-fetch, prefetch, a stash). */
const UNWATCHED_REFS = ['refs/remotes/', 'refs/prefetch/', 'refs/stash'];

const digest = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

/** Every file under `dir` (links by their target, never followed), keyed `<label>/<path>`. */
async function treeDigests(dir: string, label: string, into: Map<string, string>): Promise<void> {
  const info = await lstatIfAny(dir);
  if (info === undefined) return;
  if (!info.isDirectory()) {
    into.set(
      label,
      info.isSymbolicLink() ? `link:${await readlink(dir)}` : digest(await readFile(dir)),
    );
    return;
  }
  const names = await readdir(dir, { recursive: true });
  if (names.length > DOCUMENTS.maxWatchedFiles) {
    // Too many to watch: a value that never matches, so the step fails rather than going blind.
    into.set(label, `too-many:${randomUUID()}`);
    return;
  }
  for (const name of names.sort()) {
    const path = join(dir, name);
    const entry = await lstatIfAny(path);
    const key = `${label}/${relative(dir, path).replaceAll('\\', '/')}`;
    if (entry?.isSymbolicLink() === true) into.set(key, `link:${await readlink(path)}`);
    else if (entry?.isFile() === true) into.set(key, digest(await readFile(path)));
  }
}

export interface IntegrityScope {
  /** The project folder. */
  readonly root: string;
  /** The job whose step is checked; its own spine writes are expected. */
  readonly jobId: string;
  /** The job's worktree; its `.git` link and admin files are watched. */
  readonly worktree: string;
  /** `refs/heads/factory/<id>`: its moves are checked by the tree checks, not here. */
  readonly ownBranch: string;
  /** More files or folders to watch, by label (the pack's hooks, user-level settings). */
  readonly extra: ReadonlyMap<string, string>;
}

/** The digest of what makes the spine's own git calls run code: the shared config and the worktree's link. */
export async function gitConfigDigest(root: string, worktree: string): Promise<string> {
  const out = new Map<string, string>();
  const common = await commonGitDir(root);
  for (const name of ['config', 'config.worktree']) {
    await treeDigests(join(common, name), name, out);
  }
  await worktreeLink(worktree, out);
  return digest(JSON.stringify([...out]));
}

/** The worktree's `.git` link and the admin files it names (`commondir`, `gitdir`, …). */
async function worktreeLink(worktree: string, into: Map<string, string>): Promise<void> {
  const link = join(worktree, '.git');
  await treeDigests(link, 'worktree/.git', into);
  const text = await readFile(link, 'utf8').catch(() => '');
  const admin = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
  if (admin === undefined) return;
  for (const name of ['commondir', 'gitdir', 'config.worktree']) {
    await treeDigests(join(admin, name), `worktree/${name}`, into);
  }
}

/**
 * Takes the snapshot the spine compares around every agent run and gate (ADR-0041 limits):
 * the shared git folder's hooks, config, `info/` and the main checkout's HEAD; the job
 * worktree's git link; every ref but the job's own branch (other jobs, `master`,
 * remote-tracking refs, tags); every file of every job folder (job files, base copies,
 * approved specs, outputs); and the `extra` files. Commands run in the closed box
 * (ADR-0058) and file tools in the worktree; this is how a reach outside them is noticed. It reads files
 * directly and runs only `rev-parse` and `for-each-ref`.
 */
export async function takeSnapshot(scope: IntegrityScope): Promise<IntegritySnapshot> {
  const common = await commonGitDir(scope.root);
  const out = new Map<string, string>();
  for (const name of WATCHED_GIT) await treeDigests(join(common, name), `git/${name}`, out);
  await worktreeLink(scope.worktree, out);
  for (const name of await readdir(join(common, 'worktrees')).catch(() => [])) {
    const file = join(common, 'worktrees', name, 'config.worktree');
    await treeDigests(file, `git/worktrees/${name}/config.worktree`, out);
  }
  const refs = await gitValue(scope.root, ['for-each-ref', '--format=%(refname) %(objectname)']);
  for (const line of refs.split('\n').filter((l) => l !== '')) {
    const [name = '', sha = ''] = line.split(' ');
    if (name !== scope.ownBranch && !UNWATCHED_REFS.some((p) => name.startsWith(p))) {
      out.set(`ref/${name}`, sha);
    }
  }
  await treeDigests(join(scope.root, '.factory', 'jobs'), 'jobs', out);
  for (const [label, path] of scope.extra) await treeDigests(path, label, out);
  return out;
}

/**
 * The names that differ between two snapshots, sorted. `expected` holds the job-folder names
 * of `jobId` the spine itself wrote, with the digest of what it wrote: any other content
 * counts as a change, also when it is what was there before.
 */
export function changedNames(
  before: IntegritySnapshot,
  after: IntegritySnapshot,
  jobId: string,
  expected: ReadonlyMap<string, string>,
): string[] {
  const own = `jobs/${jobId}/`;
  const should = new Map(before);
  for (const [file, digest] of expected) should.set(`${own}${file}`, digest);
  for (const file of ALWAYS_WRITTEN) should.delete(`${own}${file}`);
  const names = new Set([...should.keys(), ...after.keys()]);
  for (const file of ALWAYS_WRITTEN) names.delete(`${own}${file}`);
  return [...names].filter((name) => should.get(name) !== after.get(name)).sort();
}
