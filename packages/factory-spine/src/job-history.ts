import type { Job } from '#spine/job.ts';
import { REVIEW_EVENTS } from '#spine/transitions.ts';

/** The event that sent the job to its stage, skipping a failure and the resume after it. */
export function causeOf(job: Job): string | undefined {
  const skip = new Set(['stage.failed', 'resume']);
  return job.history.findLast((entry) => !skip.has(entry.event))?.event;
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
