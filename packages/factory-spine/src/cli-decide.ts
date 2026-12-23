import { parsePull, PULL_FILE, type OpenedPull, type PullRequest } from '#spine/code-host.ts';
import { jobLine, type FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { JobFolder } from '#spine/job-folder.ts';
import {
  answerIntake,
  approveSpec,
  needsAnswers,
  requestSpecChanges,
  specToApprove,
} from '#spine/owner-decisions.ts';
import { printable } from '#spine/printable.ts';
import { canSendSpecBack } from '#spine/transitions.ts';

const DECISIONS = new Set(['approve-spec', 'request-spec-changes', 'resume', 'mark-merged']);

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

/**
 * The decisions that carry text between the person and the agents: approving a spec,
 * sending it back, answering intake; and the check before a merge is recorded. Undefined when the plain transition is enough.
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
  if (name === 'mark-merged') {
    await checkMerged(id, folder, command);
    return undefined;
  }
  if (name === 'resume') {
    if (!needsAnswers(await spine.get(id))) return undefined;
    const seen = (await folder.read(id, 'intake.md')) ?? '';
    out(printable(seen));
    const text = await wiring.ask('Your answers');
    out(jobLine(await answerIntake(spine, folder, id, { seen, text })));
    return 0;
  }
  if (name === 'request-spec-changes') {
    if (!canSendSpecBack(await spine.get(id))) {
      throw new FactoryError(`${id} has no spec to send back now`);
    }
    await checkReplaceable(id, folder, command);
    const text = await wiring.ask('What should change in the spec?');
    out(jobLine(await requestSpecChanges(spine, folder, id, text)));
    return 0;
  }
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
