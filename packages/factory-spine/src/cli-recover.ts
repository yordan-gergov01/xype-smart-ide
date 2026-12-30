import { BOX } from 'xype-config';

import { jobLine, type FactoryCommand } from '#spine/cli-run.ts';
import { checkCutOffSteps, HOLD_FILE } from '#spine/cut-off-steps.ts';
import { BoxError, FactoryError, JobLockedError } from '#spine/errors.ts';
import { watchedBy } from '#spine/explore-state.ts';
import { clearGuard, removeAbandoned } from '#spine/held-lock.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { RUN_LOCK, whileNothingRuns } from '#spine/owner-decisions.ts';
import { noteTrouble } from '#spine/troubles.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** Boxes of the cut-off run. Without Docker they wait for the next run, which removes them. */
async function removeBoxes({ wiring, out }: FactoryCommand, trees: Worktrees): Promise<void> {
  try {
    await wiring.boxes.ready(
      AbortSignal.any([wiring.signal, AbortSignal.timeout(BOX.askTimeoutMs)]),
    );
    await wiring.boxes.sweep(trees.key);
  } catch (error) {
    if (!(error instanceof BoxError)) throw error;
    out('Docker was not asked for boxes of that run; the next run removes them.');
  }
}

/**
 * Makes a job ready again whose run was cut off: takes away the lock nobody holds, and
 * compares the step that was cut off, which holds the job when something outside it changed.
 */
export async function recover(id: string, command: FactoryCommand): Promise<number> {
  if (!command.interactive) throw new FactoryError('recover needs a person');
  const { spine, root, wiring, out } = command;
  const folder = new JobFolder(root);
  await spine.get(id);
  const state = await folder.lock(id, RUN_LOCK);
  if (state.kind === 'held') {
    const { pid, since, elsewhere = false } = state.holder ?? {};
    if (elsewhere) {
      throw new JobLockedError(id, folder.path(id, RUN_LOCK), 'elsewhere');
    }
    const who = pid === undefined ? 'a program' : `process ${String(pid)}`;
    const when = since === undefined ? '' : ` since ${new Date(since).toISOString()}`;
    throw new FactoryError(
      `${id} is held by ${who}${when}, which still runs: stop the job there, or restart the computer`,
    );
  }
  await clearGuard(folder.path(id, RUN_LOCK));
  const cutOff = state.kind === 'abandoned';
  if (cutOff) {
    if (!(await removeAbandoned(folder.path(id, RUN_LOCK), state.text))) {
      throw new FactoryError(`${id} is being recovered or was started by another program just now`);
    }
  }
  return whileNothingRuns({ spine, folder }, id, async () => {
    const trees = await Worktrees.open(root, wiring.xypeHome);
    await checkCutOffSteps({ folder, trees, watch: watchedBy(wiring, trees), report: out });
    await removeBoxes(command, trees);
    const job = await spine.get(id);
    if (cutOff) await noteTrouble({ folder, spine, clock: command.clock }, job, 'lock');
    const held = (await folder.read(id, HOLD_FILE)) !== undefined;
    // Nothing offers to go on with a job a person has to look at first.
    out(held ? `${id}\t${job.stage}\theld` : jobLine(job));
    return 0;
  });
}
