import { parsePull, PULL_FILE } from '#spine/code-host.ts';
import { FactoryError } from '#spine/errors.ts';
import { git } from '#spine/git.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';

export interface ChangedFile {
  readonly path: string;
  readonly kind: 'added' | 'changed' | 'deleted';
}

/** The code a job changed: two commits of the project and the files that differ. */
export interface JobChanges {
  readonly base: string;
  readonly head: string;
  readonly files: readonly ChangedFile[];
}

const SHA = /^[0-9a-f]{40,64}$/;
const KINDS = new Map([
  ['A', 'added'],
  ['D', 'deleted'],
] as const);

/**
 * The commit to show: while a pull request waits, or once it is merged, the one it was opened
 * with; before that the top of the job's branch.
 */
async function headOf(root: string, folder: JobFolder, { id, stage }: Job): Promise<string> {
  const pull = stage === 'merge' ? await folder.read(id, PULL_FILE) : undefined;
  const name = pull === undefined ? `refs/heads/factory/${id}` : parsePull(pull).head;
  const ask = ['rev-parse', '--verify', '--quiet', `${name}^{commit}`];
  return (await git(root, ask, { okCodes: [1, 128] })).stdout.trim();
}

/** What the job changed against its base; undefined before anything was built. */
export async function jobChanges(
  root: string,
  folder: JobFolder,
  job: Job,
): Promise<JobChanges | undefined> {
  const base = (await folder.read(job.id, 'base/sha'))?.trim();
  if (base === undefined) return undefined;
  const head = await headOf(root, folder, job);
  if (head === '') return undefined;
  if (!SHA.test(base) || !SHA.test(head)) throw new FactoryError(`${job.id} has no usable commits`);
  const diff = ['diff-tree', '-r', '-z', '--name-status', '--no-renames', base, head];
  const words = (await git(root, diff)).stdout.split('\0');
  const files: ChangedFile[] = [];
  for (let at = 0; at + 1 < words.length; at += 2) {
    const kind = KINDS.get(words[at] as 'A' | 'D') ?? 'changed';
    files.push({ path: words[at + 1] ?? '', kind });
  }
  return files.length === 0 ? undefined : { base, head, files };
}

/** One file as a commit holds it, for the diff view. */
export async function fileAt(root: string, commit: string, path: string): Promise<string> {
  if (!SHA.test(commit)) throw new FactoryError('not a commit');
  const name = `${commit}:${path}`;
  const text = (await git(root, ['cat-file', 'blob', name])).stdout;
  if (!text.includes('\0')) return text;
  // Its id, so that two versions still differ.
  return `(a binary file, ${(await git(root, ['rev-parse', '--verify', name])).stdout.trim()})\n`;
}
