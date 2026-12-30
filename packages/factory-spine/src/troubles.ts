import type { Clock } from '#spine/clock.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
import type { Trouble } from '#spine/run-facts.ts';
import { RUNS_FILE } from '#spine/run-lines.ts';
import type { Spine } from '#spine/spine.ts';

/** The line of `runs.jsonl` for something outside the agents' work that failed. */
export const troubleLine = (job: Job, trouble: Trouble, at: Date): object => ({
  at: at.toISOString(),
  stage: job.stage,
  trouble,
});

/**
 * Notes a trouble while no step of the job runs: a step has its own record of what
 * `runs.jsonl` holds. The caller holds the job's lock.
 */
export async function noteTrouble(
  deps: { readonly folder: JobFolder; readonly spine: Spine; readonly clock: Clock },
  job: Job,
  trouble: Trouble,
): Promise<void> {
  const { folder, spine, clock } = deps;
  const at = clock.now();
  const before = (await folder.read(job.id, RUNS_FILE)) ?? '';
  // A line that was cut off must not take this one with it.
  const lead = before === '' || before.endsWith('\n') ? '' : '\n';
  await folder.append(job.id, RUNS_FILE, `${lead}${JSON.stringify(troubleLine(job, trouble, at))}`);
  await spine.observer.troubled(job, trouble, at);
}
