import { createHash } from 'node:crypto';

import { refuseHeld } from '#spine/cut-off-steps.ts';
import { FactoryError, JobLockedError, StageOutputError } from '#spine/errors.ts';
import { lockedHow } from '#spine/held-lock.ts';
import { loadBase } from '#spine/job-base.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
import { printable } from '#spine/printable.ts';
import type { Spine } from '#spine/spine.ts';
import { canSendSpecBack, type FactoryEvent } from '#spine/transitions.ts';
import { questionsOf } from '#spine/stage-docs.ts';

/** What the person told the job, oldest first; intake and the spec writer read it. */
export const OWNER_NOTES = 'owner-notes.md';
/** The sha256 of the spec text the person approved. */
export const APPROVED_SPEC = 'spec-approved';

/** The spec the person last sent back, kept while new ones replace `spec.md`. */
export const PREVIOUS_SPEC = 'previous-spec.md';

const SPEC = 'spec.md';
/** Held for every decision, so none lands in the middle of a run or of another decision. */
export const RUN_LOCK = 'run.lock';

export function digestOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Intake asked questions and the job waits for the person's answers. */
export function needsAnswers(job: Job): boolean {
  return job.status === 'needs-human' && job.history.at(-1)?.event === 'intake.needs-info';
}

/**
 * Refuses while any job runs: its integrity check would take the person's change for the
 * stage's own and hold the jobs. `own` is a job whose lock the caller holds.
 */
export async function assertNothingRuns(
  spine: Spine,
  folder: JobFolder,
  own?: string,
): Promise<void> {
  for (const { id } of await spine.list()) {
    if (id === own) continue;
    const state = await folder.lock(id, RUN_LOCK);
    if (state.kind !== 'free') {
      throw new JobLockedError(id, folder.path(id, RUN_LOCK), lockedHow(state));
    }
  }
}

/** Does `work` while this job is locked and no other job runs. */
export function whileNothingRuns<T>(
  { spine, folder }: { readonly spine: Spine; readonly folder: JobFolder },
  id: string,
  work: () => Promise<T>,
): Promise<T> {
  return folder.locked(id, RUN_LOCK, async () => {
    await assertNothingRuns(spine, folder, id);
    return work();
  });
}

async function specText(folder: JobFolder, id: string): Promise<string> {
  const text = await folder.read(id, SPEC);
  if (text === undefined) throw new FactoryError(`${id} has no ${SPEC}`);
  return text;
}

/** The spec that waits for approval, as the person should see it. */
export async function specToApprove(spine: Spine, folder: JobFolder, id: string): Promise<string> {
  const job = await spine.get(id);
  if (job.stage !== 'spec-approval' || job.status !== 'waiting-human') {
    throw new FactoryError(`${id} has no spec waiting for approval`);
  }
  return specText(folder, id);
}

/**
 * Approves exactly the text the person saw: refused when the file changed meanwhile, and
 * its digest is kept, so later stages refuse any other text.
 */
export async function approveSpec(
  spine: Spine,
  folder: JobFolder,
  id: string,
  seen: string,
): Promise<Job> {
  return whileNothingRuns({ spine, folder }, id, async () => {
    if ((await specToApprove(spine, folder, id)) !== seen) {
      throw new FactoryError(`${id}: ${SPEC} changed while you read it; read it again`);
    }
    await folder.write(id, APPROVED_SPEC, `${digestOf(seen)}\n`);
    return spine.decide(id, { type: 'spec.approved' });
  });
}

function given(text: string): string {
  const words = text.trim();
  if (words === '') throw new FactoryError('nothing was written; the job stays where it was');
  return words;
}

/** Adds the note and takes the decision; a refused decision leaves the notes as they were. */
async function decideWithNote(
  { spine, folder }: { readonly spine: Spine; readonly folder: JobFolder },
  id: string,
  note: string,
  event: FactoryEvent,
): Promise<Job> {
  const before = (await folder.read(id, OWNER_NOTES)) ?? '';
  await folder.write(id, OWNER_NOTES, `${before}${note}\n\n`);
  try {
    return await spine.decide(id, event);
  } catch (error) {
    await folder.write(id, OWNER_NOTES, before);
    throw error;
  }
}

/** Sends the spec back with what should change; the writer gets the words and that spec. */
export async function requestSpecChanges(
  spine: Spine,
  folder: JobFolder,
  id: string,
  text: string,
): Promise<Job> {
  const words = given(text);
  return whileNothingRuns({ spine, folder }, id, async () => {
    if (!canSendSpecBack(await spine.get(id))) {
      throw new FactoryError(`${id} has no spec to send back now`);
    }
    await folder.write(id, PREVIOUS_SPEC, await specText(folder, id));
    const note = `## Changes to the spec\n\n${words}`;
    return decideWithNote({ spine, folder }, id, note, { type: 'spec.changes-requested' });
  });
}

/**
 * Answers the questions the person saw and lets the job run intake again. The questions
 * are an agent's words: they are kept above the answers quoted line by line, with no
 * character left that could end the quote.
 */
export async function answerIntake(
  spine: Spine,
  folder: JobFolder,
  id: string,
  answer: { readonly seen: string; readonly text: string },
): Promise<Job> {
  const words = given(answer.text);
  return whileNothingRuns({ spine, folder }, id, async () => {
    if (!needsAnswers(await spine.get(id))) throw new FactoryError(`${id} has no open questions`);
    if ((await folder.read(id, 'intake.md')) !== answer.seen) {
      throw new FactoryError(`${id}: the questions changed while you read them; read them again`);
    }
    const quoted = printable(questionsOf(answer.seen))
      .split('\n')
      .map((line) => `> ${line}`);
    const note = ['## Intake asked', '', ...quoted, '', '## The owner answered', '', words];
    return decideWithNote({ spine, folder }, id, note.join('\n'), { type: 'resume' });
  });
}

/**
 * Ends merged work of a project that names no address to check it at; undefined when the
 * job is not there or has an address.
 */
export async function skipVerify(
  spine: Spine,
  folder: JobFolder,
  id: string,
): Promise<Job | undefined> {
  if (!waitsForVerify(await spine.get(id))) return undefined;
  return folder.locked(id, RUN_LOCK, async () => {
    await assertNothingRuns(spine, folder, id);
    await refuseHeld(folder, id, await spine.list());
    return waitsForVerify(await spine.get(id)) ? skip(spine, folder, id) : undefined;
  });
}

const waitsForVerify = ({ stage, status }: Job): boolean =>
  stage === 'verify' && status === 'active';

async function skip(spine: Spine, folder: JobFolder, id: string): Promise<Job | undefined> {
  if ((await loadBase(folder, id)).config.verify !== undefined) return undefined;
  return spine.send(id, { type: 'verify.skipped' });
}

/** `recordMerge` for a caller that holds the job's lock. */
export async function recordMergeLocked(spine: Spine, folder: JobFolder, id: string): Promise<Job> {
  const merged = await spine.decide(id, { type: 'merge.done' });
  // The merge stays recorded; what a hold may have changed must not end the job.
  await refuseHeld(folder, id, await spine.list());
  return (await skip(spine, folder, id)) ?? merged;
}

/** Records the merge a person made; the job then waits to be verified, or is done. */
export function recordMerge(spine: Spine, folder: JobFolder, id: string): Promise<Job> {
  return whileNothingRuns({ spine, folder }, id, () => recordMergeLocked(spine, folder, id));
}

/** Closes merged work whose criteria were not all proven, as the person decided. */
export function finishUnverified(spine: Spine, folder: JobFolder, id: string): Promise<Job> {
  return whileNothingRuns({ spine, folder }, id, () => spine.decide(id, { type: 'verify.waived' }));
}

/** Lets a job that used up its limits use as much once more. */
export function allowMore(spine: Spine, folder: JobFolder, id: string): Promise<Job> {
  return whileNothingRuns({ spine, folder }, id, () => spine.decide(id, { type: 'limit.raised' }));
}

/** Takes the failed checks again, before another build is paid for. */
export function checkAgain(spine: Spine, folder: JobFolder, id: string): Promise<Job> {
  return whileNothingRuns({ spine, folder }, id, () => spine.decide(id, { type: 'checks.again' }));
}

/** The approved spec, for every stage after approval; any other text fails the stage. */
export async function approvedSpec(
  read: (name: string) => Promise<string | undefined>,
): Promise<string> {
  const [text, digest] = [await read(SPEC), await read(APPROVED_SPEC)];
  if (text === undefined || digest === undefined || digest.trim() !== digestOf(text)) {
    throw new StageOutputError(
      `${SPEC} is not the text a person approved; restore that text, or end the job`,
    );
  }
  return text;
}
