// The board: every job in the group that says who has to act.

import type { JobSummary } from 'factory-spine';

export const GROUPS = ['Needs you', 'Running', 'Ready to run', 'Finished'] as const;
export type Group = (typeof GROUPS)[number];

export function groupOf({ job, running, cutOff, held }: JobSummary): Group {
  // Also a finished job: the lock it left keeps every other job from running.
  if (cutOff) return 'Needs you';
  if (job.status === 'done' || job.status === 'rejected') return 'Finished';
  if (running) return 'Running';
  if (held !== undefined || job.status !== 'active') return 'Needs you';
  return 'Ready to run';
}

export const STAGE_NAMES: Readonly<Partial<Record<JobSummary['job']['stage'], string>>> = {
  'spec-approval': 'spec approval',
  gate: 'checks',
  pr: 'pull request',
};

/** Where the job is, in a few words. */
export function stateOf({ job, cutOff, held, needsAnswers }: JobSummary): string {
  const stage = STAGE_NAMES[job.stage] ?? job.stage;
  if (cutOff) return `${stage}: cut off`;
  if (job.status === 'rejected') return `stopped at ${stage}`;
  if (job.status === 'done') return 'done';
  if (held !== undefined) return `${stage}: held`;
  if (needsAnswers) return `${stage}: has questions`;
  if (job.status === 'needs-human') return `${stage}: needs you`;
  return job.status === 'waiting-human' ? `${stage}: waits for you` : stage;
}

export interface BoardGroup {
  readonly name: Group;
  readonly jobs: readonly JobSummary[];
}

/** The groups that have jobs, in the order a person should look at them. */
export function board(jobs: readonly JobSummary[]): readonly BoardGroup[] {
  return GROUPS.map((name) => ({ name, jobs: jobs.filter((job) => groupOf(job) === name) })).filter(
    (group) => group.jobs.length > 0,
  );
}
