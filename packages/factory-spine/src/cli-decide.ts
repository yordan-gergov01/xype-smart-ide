import { parsePull, PULL_FILE, type OpenedPull, type PullRequest } from '#spine/code-host.ts';
import { jobLine, reportMerged, type FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { proofText, REPORT_FILE } from '#spine/verify-report.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { jobUsage, usageText } from '#spine/job-usage.ts';
import {
  allowMore,
  answerIntake,
  approveSpec,
  checkAgain,
  finishUnverified,
  needsAnswers,
  recordMerge,
  recordMergeLocked,
  requestSpecChanges,
  specToApprove,
  whileNothingRuns,
} from '#spine/owner-decisions.ts';
import { previewNote } from '#spine/preview-check.ts';
import { printable } from '#spine/printable.ts';
import { atLimit, canCheckAgain, canSendSpecBack, canWaive } from '#spine/transitions.ts';

/** Undefined when the plain transition is still to be made. */
type Decide = (
  id: string,
  folder: JobFolder,
  command: FactoryCommand,
) => Promise<number | undefined>;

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

/** The pull request as `merge` names it before it asks; the panel compares it with its page. */
export function mergeTarget({ url, head, into }: OpenedPull): string {
  return `${url} at commit ${head} into ${into}`;
}

/** The job's pull request, open and with nothing the evidence does not cover, or merged. */
async function mergeable(id: string, folder: JobFolder, command: FactoryCommand) {
  const pull = await waitingPull(id, folder, command);
  if (pull === undefined) throw new FactoryError(`${id} has no pull request that waits`);
  const { opened, now } = pull;
  if (now.state === 'open' && now.head !== opened.head) {
    throw new FactoryError(`${id}: ${now.url} has commits the evidence does not cover`);
  }
  return pull;
}

/**
 * Merges the job's pull request on the host once the person agrees, and records it. One
 * that is already merged only has to be recorded.
 */
const merge: Decide = async (id, folder, command) => {
  const { spine, out, wiring } = command;
  const { opened, now } = await mergeable(id, folder, command);
  if (now.state === 'open') {
    const checks = await previewNote((name) => folder.read(id, name), opened.head);
    if (checks !== undefined) out(checks);
    // Last: the panel compares it with what its page showed.
    out(mergeTarget(opened));
    if (!(await wiring.confirm(`Merge this pull request of ${id}? [y/N] `))) {
      out('Not merged; the job still waits.');
      return 0;
    }
  }
  // The question may have stayed open for long: everything is looked at again.
  const job = await whileNothingRuns({ spine, folder }, id, async () => {
    const again = await mergeable(id, folder, command);
    if (mergeTarget(again.opened) !== mergeTarget(opened)) {
      throw new FactoryError(`${id}: the pull request changed while you decided; look again`);
    }
    if (again.now.state === 'open') {
      await (await wiring.host(command.root)).merge(opened.number, opened.head, wiring.signal);
    }
    await checkMerged(id, folder, command);
    return recordMergeLocked(spine, folder, id);
  });
  return reportMerged(job, command);
};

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
const closeUnverified: Decide = async (id, folder, command) => {
  const { spine, out, wiring } = command;
  if (!canWaive(await spine.get(id))) throw new FactoryError(`${id} has no merged work to close`);
  out(proofText(id, (await folder.read(id, REPORT_FILE)) ?? ''));
  if (!(await wiring.confirm(`Close ${id} although not every criterion is proven? [y/N] `))) {
    out('Not closed; the job stays where it was.');
    return 0;
  }
  return reportMerged(await finishUnverified(spine, folder, id), command);
};

const approve: Decide = async (id, folder, { spine, out, wiring }) => {
  const spec = await specToApprove(spine, folder, id);
  out(printable(spec));
  const lines = String(spec.trimEnd().split('\n').length);
  if (!(await wiring.confirm(`Approve this spec for ${id} (${lines} lines above)? [y/N] `))) {
    out('Not approved; the job still waits.');
    return 0;
  }
  out(jobLine(await approveSpec(spine, folder, id, spec)));
  return 0;
};

const sendBack: Decide = async (id, folder, command) => {
  const { spine, out, wiring } = command;
  if (!canSendSpecBack(await spine.get(id))) {
    throw new FactoryError(`${id} has no spec to send back now`);
  }
  await checkReplaceable(id, folder, command);
  const text = await wiring.ask('What should change in the spec?');
  out(jobLine(await requestSpecChanges(spine, folder, id, text)));
  return 0;
};

const resume: Decide = async (id, folder, { spine, out, wiring }) => {
  if (!needsAnswers(await spine.get(id))) return undefined;
  const seen = (await folder.read(id, 'intake.md')) ?? '';
  out(printable(seen));
  const text = await wiring.ask('Your answers');
  out(jobLine(await answerIntake(spine, folder, id, { seen, text })));
  return 0;
};

const allow: Decide = async (id, folder, { spine, out, wiring }) => {
  const job = await spine.get(id);
  const usage = atLimit(job) ? await jobUsage(folder, job) : undefined;
  if (usage === undefined) throw new FactoryError(`${id} has not used up its limits`);
  out(`${id} used ${usageText(usage.used, usage.allowed)}.`);
  const once = 'as much once more as its settings give a job';
  if (!(await wiring.confirm(`Allow ${id} ${once}? [y/N] `))) {
    out('Nothing more is allowed; the job stays where it was.');
    return 0;
  }
  out(jobLine(await allowMore(spine, folder, id)));
  return 0;
};

const again: Decide = async (id, folder, { spine, out, wiring }) => {
  if (!canCheckAgain(await spine.get(id))) {
    throw new FactoryError(`${id} has no failed checks to run again`);
  }
  const lost =
    'What a stopped build made is dropped, and every other edit in the worktree of the job.';
  if (!(await wiring.confirm(`Check ${id} again without a new build? ${lost} [y/N] `))) {
    out('Nothing changed; the next run builds.');
    return 0;
  }
  out(jobLine(await checkAgain(spine, folder, id)));
  return 0;
};

const DECISIONS: ReadonlyMap<string, Decide> = new Map<string, Decide>([
  ['approve-spec', approve],
  ['request-spec-changes', sendBack],
  ['resume', resume],
  ['merge', merge],
  ['allow-more', allow],
  ['check-again', again],
  ['finish-unverified', closeUnverified],
  [
    'mark-merged',
    async (id, folder, command) => {
      await checkMerged(id, folder, command);
      return reportMerged(await recordMerge(command.spine, folder, id), command);
    },
  ],
]);

/**
 * The decisions that carry text between the person and the agents: approving a spec,
 * sending it back, answering intake; allowing a job more, checking again; merging or
 * recording a merge, and closing merged work that is not proven.
 * Undefined when the plain transition is enough.
 */
export async function decideWithText(
  name: string,
  id: string,
  command: FactoryCommand,
): Promise<number | undefined> {
  const decide = DECISIONS.get(name);
  if (decide === undefined) return undefined;
  if (!command.interactive) {
    throw new FactoryError(`${name} needs a person at an interactive terminal`);
  }
  return decide(id, new JobFolder(command.root), command);
}
