import { refuseAfterTrial } from '#spine/checks-trial.ts';
import type { FactoryCommand } from '#spine/cli-run.ts';
import { checkCutOffSteps, refuseHeld } from '#spine/cut-off-steps.ts';
import { watchedBy } from '#spine/explore-state.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { assertNothingRuns } from '#spine/owner-decisions.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** Nothing else runs, and no step or trial that was cut off left a doubt. */
export async function refuseUnsafeStart(
  { spine, root, wiring, out }: FactoryCommand,
  { endsJob = false } = {},
): Promise<void> {
  const folder = new JobFolder(root);
  await assertNothingRuns(spine, folder);
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const watch = watchedBy(wiring, trees);
  if (!endsJob) await refuseAfterTrial(trees, watch);
  await checkCutOffSteps({ folder, trees, watch, report: out });
}

/**
 * Before a person's sign-in is read: no agent works now, and nothing an earlier step changed
 * waits for a person. It could be the program that handles the sign-in, or a job's files.
 */
export async function refuseUnsafeSignIn(command: FactoryCommand): Promise<void> {
  await refuseUnsafeStart(command);
  const [folder, jobs] = [new JobFolder(command.root), await command.spine.list()];
  for (const id of ['', ...jobs.map((job) => job.id)]) await refuseHeld(folder, id, jobs);
}
