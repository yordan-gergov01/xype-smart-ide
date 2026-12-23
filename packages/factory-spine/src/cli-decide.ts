import { parsePull, PULL_FILE, type OpenedPull, type PullRequest } from '#spine/code-host.ts';
import { jobLine, reportMerged, type FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { REPORT_FILE } from '#spine/verify-report.ts';
import { JobFolder } from '#spine/job-folder.ts';
import {
  answerIntake,
  approveSpec,
  finishUnverified,
  needsAnswers,
  recordMerge,
  requestSpecChanges,
  specToApprove,
} from '#spine/owner-decisions.ts';
import { printable } from '#spine/printable.ts';
import { canSendSpecBack, canWaive } from '#spine/transitions.ts';

const DECISIONS = new Set([
  'approve-spec',
  'request-spec-changes',
  'resume',
  'mark-merged',
  'finish-unverified',
]);

/** The job's pull request as the host has it now, when the job waits for its merge. */
async function waitingPull(
  id: string,
  folder: JobFolder,
  { spine, root, wiring }: FactoryCommand,
): Promise<{ readonly opened: OpenedPull; readonly now: PullRequest } | undefined> {
  const { stage, status } = await spine.get(id);
  // At any other stage the transition decides by itself.
  if (stage !== 'merge' || status !== 'waiting-human') return undefined;
  const opened = parsePull((await folder.read(id, PULL_FILE)) ?? '');
  const now = await (await wiring.host(root)).pull(opened.number, wiring.signal);
  if (now.url !== opened.url || now.into !== opened.into) {
    throw new FactoryError(`${id}: ${opened.url} into ${opened.into} is not what the host has now`);
  }
  return { opened, now };
}

/** Refuses `mark-merged` until the job's pull request is merged on the host. */
async function checkMerged(id: string, folder: JobFolder, command: FactoryCommand): Promise<void> {
  const pull = await waitingPull(id, folder, command);
  if (pull === undefined) return;
  const { opened, now } = pull;
  if (now.state !== 'merged') {
    const next = now.state === 'open' ? '' : ': it was closed; reopen it or cancel the job';
    throw new FactoryError(`${id}: ${now.url} is not merged${next}`);
  }
  if (now.head !== opened.head) {
    command.out(`${id}: the merged branch had commits the evidence does not cover`);
  }
}

/** Refuses to send back work that is merged, or that the next push could not replace. */
async function checkReplaceable(
  id: string,
  folder: JobFolder,
  command: FactoryCommand,
): Promise<void> {
  const pull = await waitingPull(id, folder, command);
  if (pull === undefined) return;
  const { opened, now } = pull;
  if (now.state === 'merged') {
    throw new FactoryError(`${id}: ${now.url} is merged; mark-merged ${id} records it`);
  }
  // Once it is closed and its branch deleted, the next push makes the branch anew.
  if (now.state === 'open' && now.head !== opened.head) {
    throw new FactoryError(
      `${id}: ${now.url} has commits the factory did not push, and it never replaces those; ` +
        'take them off the branch, or delete the branch on the host',
    );
  }
}

/** Shows what the checks found, and closes the merged work once the person agrees. */
async function closeUnverified(
  id: string,
  folder: JobFolder,
  command: FactoryCommand,
): Promise<number> {
  const { spine, out, wiring } = command;
  if (!canWaive(await spine.get(id))) throw new FactoryError(`${id} has no merged work to close`);
  const report = (await folder.read(id, REPORT_FILE)) ?? '';
  out(report === '' ? `${id}: nothing was checked in a browser` : printable(report));
  if (!(await wiring.confirm(`Close ${id} although not every criterion is proven? [y/N] `))) {
    out('Not closed; the job stays where it was.');
    return 0;
  }
  return reportMerged(await finishUnverified(spine, folder, id), command);
}

/**
 * The decisions that carry text between the person and the agents: approving a spec,
 * sending it back, answering intake; recording a merge and closing work that is not proven.
 * Undefined when the plain transition is enough.
 */
export async function decideWithText(
  name: string,
  id: string,
  command: FactoryCommand,
): Promise<number | undefined> {
  if (!DECISIONS.has(name)) return undefined;
  if (!command.interactive) {
    throw new FactoryError(`${name} needs a person at an interactive terminal`);
  }
  const { spine, out, wiring } = command;
  const folder = new JobFolder(command.root);
  if (name === 'mark-merged') return markMerged(id, folder, command);
  if (name === 'finish-unverified') return closeUnverified(id, folder, command);
  if (name === 'approve-spec') return approve(id, folder, command);
  if (name === 'resume') {
    if (!needsAnswers(await spine.get(id))) return undefined;
    const seen = (await folder.read(id, 'intake.md')) ?? '';
    out(printable(seen));
    const text = await wiring.ask('Your answers');
    out(jobLine(await answerIntake(spine, folder, id, { seen, text })));
    return 0;
  }
  if (!canSendSpecBack(await spine.get(id))) {
    throw new FactoryError(`${id} has no spec to send back now`);
  }
  await checkReplaceable(id, folder, command);
  const text = await wiring.ask('What should change in the spec?');
  out(jobLine(await requestSpecChanges(spine, folder, id, text)));
  return 0;
}

async function markMerged(id: string, folder: JobFolder, command: FactoryCommand): Promise<number> {
  await checkMerged(id, folder, command);
  return reportMerged(await recordMerge(command.spine, folder, id), command);
}

/** Shows the spec that waits and approves exactly that text once the person agrees. */
async function approve(
  id: string,
  folder: JobFolder,
  { spine, out, wiring }: FactoryCommand,
): Promise<number> {
  const spec = await specToApprove(spine, folder, id);
  out(printable(spec));
  const lines = String(spec.trimEnd().split('\n').length);
  if (!(await wiring.confirm(`Approve this spec for ${id} (${lines} lines above)? [y/N] `))) {
    out('Not approved; the job still waits.');
    return 0;
  }
  out(jobLine(await approveSpec(spine, folder, id, spec)));
  return 0;
}
