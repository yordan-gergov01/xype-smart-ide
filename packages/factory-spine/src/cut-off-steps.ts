import { IntegrityHoldError } from '#spine/errors.ts';
import { takeSnapshot, type IntegrityScope } from '#spine/integrity.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import { JOB_ID_PATTERN, type Job } from '#spine/job.ts';
import { printable } from '#spine/printable.ts';
import { RUNS_FILE } from '#spine/run-lines.ts';
import { StepRecord } from '#spine/step-record.ts';
import type { Worktrees } from '#spine/worktrees.ts';

/** Written when the integrity check fails; `run` refuses while it exists. */
export const HOLD_FILE = 'integrity-hold.txt';

const OF_JOB = new RegExp(`^jobs/(${JOB_ID_PATTERN})/`);

export interface IntegrityDeps {
  readonly folder: JobFolder;
  readonly trees: Worktrees;
  /** More files or folders the integrity check watches (the pack's hooks, user settings). */
  readonly watch?: ReadonlyMap<string, string>;
  /** One line of progress for the person watching: metadata only, never agent text. */
  readonly report: (line: string) => void;
}

/** What the integrity check watches around a step of this job. */
export function integrityScope({ trees, watch }: IntegrityDeps, id: string): IntegrityScope {
  const tree = trees.place(id);
  return {
    root: trees.root,
    jobId: id,
    worktree: tree.path,
    ownBranch: `refs/heads/${tree.branch}`,
    extra: watch ?? new Map<string, string>(),
  };
}

/**
 * Holds the job and every job whose folder was touched (its spec or approval may be forged):
 * kept on disk, so the next run refuses until a person has looked (see the runbook).
 */
export async function holdJobs(
  { folder, report }: IntegrityDeps,
  at: { readonly id: string; readonly step: string },
  changed: readonly string[],
): Promise<void> {
  const names = [...new Set(changed)].join(', ');
  const touched = changed.flatMap((name) => OF_JOB.exec(name)?.[1] ?? []);
  for (const id of new Set([at.id, ...touched])) await folder.write(id, HOLD_FILE, `${names}\n`);
  report(`${at.id} ${at.step}: failed: changed outside the job: ${names}`);
}

/**
 * IntegrityHoldError when the job is held, or when any job, a cancelled one too, is held for
 * something all jobs share (git hooks or config, the stage guard): it would reach this one.
 */
export async function refuseHeld(
  folder: JobFolder,
  id: string,
  jobs: readonly Job[],
): Promise<void> {
  for (const job of jobs) {
    const names = (await folder.read(job.id, HOLD_FILE))?.trim();
    if (names === undefined) continue;
    if (job.id !== id && names.split(', ').every((name) => name.startsWith('jobs/'))) continue;
    throw new IntegrityHoldError(
      `${job.id}: an earlier step changed ${printable(names)}. Inspect and undo that, then delete ` +
        `.factory/jobs/${job.id}/${HOLD_FILE} to run on.`,
    );
  }
}

/**
 * Compares every step that was cut off (its spine was ended) with its record, before
 * anything uses or changes the project's jobs. Call it only while no job runs.
 */
export async function checkCutOffSteps(deps: IntegrityDeps): Promise<void> {
  for (const id of await deps.trees.recorded()) {
    const record = new StepRecord(deps.trees.recordPath(id));
    const now = await takeSnapshot(integrityScope(deps, id));
    const runs = await deps.folder.read(id, RUNS_FILE);
    const changed = await record.changedSince(now, id, runs);
    if (changed.length > 0) await holdJobs(deps, { id, step: 'cut-off step' }, changed);
    await record.clear();
  }
}
