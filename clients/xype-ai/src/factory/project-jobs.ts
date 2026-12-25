// The jobs of a project, read from its files; nothing is changed or started.

import { FsJobStore, JobFolder, jobSummary, printable, type JobSummary } from 'factory-spine';

import { board, groupOf, stateOf, type Group } from './board.ts';

/** The jobs of one project that the home page lists; the rest it only counts. */
const SHOWN = 10;
const MAX_TITLE = 200;

export async function projectJobs(root: string): Promise<readonly JobSummary[]> {
  const folder = new JobFolder(root);
  const jobs = await new FsJobStore(root).list();
  return Promise.all(jobs.map((job) => jobSummary(folder, job)));
}

/** A job as the home page shows it; `xype-home` checks this shape on its side. */
export interface UnfinishedJob {
  readonly id: string;
  /** Text from outside with invisible characters as codes; still data, never markup. */
  readonly title: string;
  readonly group: Group;
  readonly state: string;
}

export type Unfinished =
  | {
      readonly jobs: readonly UnfinishedJob[];
      /** How many more there are. */
      readonly more: number;
    }
  /** The jobs could not be read: an empty answer would hide it. */
  | { readonly broken: true };

const NONE: Unfinished = { jobs: [], more: 0 };

/**
 * Whether the path is on a drive of this computer. A network path would send the user's
 * Windows sign-in to its server; a mapped drive cannot be told apart here.
 */
export function isDrivePath(root: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? /^[a-z]:[\\/]/i.test(root) : /^\/(?!\/)/.test(root);
}

/**
 * What `xype.factory.unfinished` answers the home page for one project's folder. The person
 * may not have it open, so only a project they opened and trusted before is read.
 */
export async function unfinishedJobs(
  root: unknown,
  trusted: readonly string[],
): Promise<Unfinished> {
  if (typeof root !== 'string' || !trusted.includes(root)) return NONE;
  if (!isDrivePath(root, process.platform)) return NONE;
  try {
    const summaries = (await projectJobs(root)).filter((job) => groupOf(job) !== 'Finished');
    const jobs = board(summaries).flatMap(({ name, jobs }) =>
      jobs.map((summary) => ({
        id: summary.job.id,
        title: printable((summary.title ?? '').slice(0, MAX_TITLE)),
        group: name,
        state: stateOf(summary),
      })),
    );
    return { jobs: jobs.slice(0, SHOWN), more: Math.max(0, jobs.length - SHOWN) };
  } catch {
    return { broken: true };
  }
}
