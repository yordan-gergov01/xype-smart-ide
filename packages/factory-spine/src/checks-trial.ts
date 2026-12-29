import { randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { GATE } from 'xype-config';

import type { FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError, IntegrityHoldError } from '#spine/errors.ts';
import { watchedBy } from '#spine/explore-state.ts';
import { codeOf, lstatIfAny, readIfAny, renameOver, writeNew } from '#spine/fs-paths.ts';
import { type GateResult } from '#spine/gate.ts';
import { refuseFilters } from '#spine/git.ts';
import { changedNames, takeSnapshot, type IntegritySnapshot } from '#spine/integrity.ts';
import { boxFiles } from '#spine/job-base.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { assertNothingRuns } from '#spine/owner-decisions.ts';
import { printable } from '#spine/printable.ts';
import { StepRecord } from '#spine/step-record.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** Stands where a job's id would: no job folder has this name. */
const TRIAL = 'trial';
const OVERLAY = 'overlay/';

/**
 * What a job's step watches, and the project's own settings: the person commits them after
 * the trial, so the checks must not have changed them.
 */
async function snapshot(
  trees: Worktrees,
  extra: ReadonlyMap<string, string>,
): Promise<IntegritySnapshot> {
  const { root, trial } = trees;
  const overlay = join(root, '.factory');
  const names = (await readdir(overlay)).filter((name) => name !== 'jobs');
  const own = names.map((name): [string, string] => [`${OVERLAY}${name}`, join(overlay, name)]);
  const ignore: [string, string] = [`${OVERLAY}.gitignore`, join(root, '.gitignore')];
  const watch = new Map([...extra, ...own, ignore]);
  return takeSnapshot({ root, jobId: TRIAL, worktree: trial.path, ownBranch: '', extra: watch });
}

/** Keeps the hold on disk, whatever the checks did to the folder it goes in. */
async function hold(trees: Worktrees, changed: readonly string[]): Promise<void> {
  if (changed.length === 0) return;
  const { hold: file } = trees.trial;
  const names = changed.join(', ');
  try {
    await trees.prepareTrial();
    await rm(file, { recursive: true, force: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeNew(temp, `${names}\n`);
    await renameOver(temp, file);
  } catch {
    throw new IntegrityHoldError(
      `the trial of the checks changed ${printable(names)}, and this could not be recorded. ` +
        'Undo that before you start any job',
    );
  }
}

/**
 * Refuses while a trial of the checks runs, or after one changed something outside its
 * checkout: it ran the project's code, and the next job would take the change for its own
 * clean start. A trial that was cut off is compared first.
 */
export async function refuseAfterTrial(
  trees: Worktrees,
  extra: ReadonlyMap<string, string>,
): Promise<void> {
  const { lock, record, hold: held } = trees.trial;
  if ((await lstatIfAny(lock)) !== undefined) {
    throw new FactoryError(`setup is trying the checks; if nothing runs, delete ${lock}`);
  }
  if ((await lstatIfAny(record)) !== undefined) {
    const step = new StepRecord(record);
    const changed = await step.changedSince(await snapshot(trees, extra), TRIAL);
    // The checkout may be gone, and the person may have edited their settings since.
    const mine = (name: string): boolean => /^(?:worktree|overlay)\//.test(name);
    await hold(
      trees,
      changed.filter((name) => !mine(name)),
    );
    await step.clear();
  }
  const names = (await readIfAny(held))?.trim();
  if (names !== undefined) {
    throw new IntegrityHoldError(
      `the trial of the checks changed ${printable(names)}. Look at that and undo it, or keep it ` +
        `if the project's own install always does it; then delete ${held}`,
    );
  }
}

/** One run at a time, for this project, on this machine. */
async function locked<T>(lock: string, work: () => Promise<T>): Promise<T> {
  try {
    await writeNew(lock, `${String(process.pid)}\n`);
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw error;
    throw new FactoryError(`setup is trying the checks; if nothing runs, delete ${lock}`);
  }
  try {
    return await work();
  } finally {
    await rm(lock, { force: true });
  }
}

/** The gate, with the integrity check a job's step has around it. */
async function watched(
  { root, wiring, out }: FactoryCommand,
  trees: Worktrees,
  sha: string,
): Promise<GateResult> {
  const record = new StepRecord(trees.trial.record);
  const watch = watchedBy(wiring, trees);
  const before = await snapshot(trees, watch);
  await record.save(before, new Map());
  try {
    const own = (name: string): string => join(root, '.factory', name);
    const box = await boxFiles((name) => readIfAny(own(name)));
    const order = {
      ...box,
      label: trees.key,
      repository: root,
      base: sha,
      head: sha,
    };
    const limits = { timeoutMs: GATE.timeoutMs, band: 'low' } as const;
    const gate = { checksFile: own('checks.sh'), order, ...limits, report: out };
    return await wiring.gate.run(gate, wiring.signal);
  } finally {
    // Checks that leave nothing to compare with are held too.
    const after = await snapshot(trees, watch).catch(() => undefined);
    const lost = ['something that can no longer be compared'];
    await hold(trees, after === undefined ? lost : changedNames(before, after, TRIAL, new Map()));
    await record.clear();
  }
}

/**
 * The checks on the current commit in a new box, as the gate runs them on a build, with the
 * settings as they are now. IntegrityHoldError when something outside the box changed.
 */
export async function tryChecks(command: FactoryCommand): Promise<GateResult> {
  const { spine, root, wiring } = command;
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const sha = await trees.projectHead();
  await trees.prepareTrial();
  const result = await locked(trees.trial.lock, async () => {
    await assertNothingRuns(spine, new JobFolder(root));
    await wiring.boxes.ready(wiring.signal);
    await wiring.boxes.sweep(trees.key);
    await refuseFilters(root);
    return watched(command, trees, sha);
  });
  await refuseAfterTrial(trees, watchedBy(wiring, trees));
  return result;
}
