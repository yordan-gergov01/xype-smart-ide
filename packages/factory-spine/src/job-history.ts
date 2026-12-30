import type { Job } from '#spine/job.ts';
import { REVIEW_EVENTS } from '#spine/transitions.ts';

/** What only stopped the job for a while, and what let it go on. */
const PAUSES: ReadonlySet<string> = new Set([
  'stage.failed',
  'resume',
  'limit.reached',
  'limit.raised',
]);

/** The event that sent the job to its stage, skipping a failure and the resume after it. */
export function causeOf(job: Job): string | undefined {
  return job.history.findLast((entry) => !PAUSES.has(entry.event))?.event;
}

/** Events since the build last started fresh: with new tests, after a review or a resume. */
export function sinceBuildStart(job: Job): readonly string[] {
  const starts = new Set(['tests.written', 'resume', ...REVIEW_EVENTS]);
  const events = job.history.map((entry) => entry.event);
  return events.slice(events.findLastIndex((event) => starts.has(event)) + 1);
}

/** True when a review asked for something since the spec was last approved. */
export function hasOpenReview(job: Job): boolean {
  const events = job.history.map((entry) => entry.event);
  const asked = events.findLastIndex((event) => REVIEW_EVENTS.includes(event));
  return asked > events.lastIndexOf('spec.approved');
}

/** Builds that answered failed checks since the build last started fresh. */
export function corrections(job: Job): number {
  const events = sinceBuildStart(job);
  const failed = events.indexOf('gate.failed');
  return failed < 0 ? 0 : events.slice(failed).filter((event) => event === 'build.done').length;
}

/** True when a build answered the last failed checks, so these are the checks of new work. */
export function builtSinceFailure(job: Job): boolean {
  const events = sinceBuildStart(job);
  const failed = events.lastIndexOf('gate.failed');
  return failed >= 0 && events.slice(failed).includes('build.done');
}
