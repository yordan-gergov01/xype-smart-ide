import type { Job } from '#spine/job.ts';
import { needsAnswers } from '#spine/owner-decisions.ts';

/** What the person can do next when a run stopped at this job's stage. */
export function stopNote(job: Job): string | undefined {
  const { id, stage, status, history } = job;
  const last = history.at(-1)?.event;
  if (stage === 'spec-approval') {
    return `${id}: the spec waits; approve-spec ${id} shows it and asks`;
  }
  if (needsAnswers(job)) {
    return `${id}: intake has questions; resume ${id} shows them and takes your answers`;
  }
  if (status === 'needs-human' && last === 'review.changes') {
    return (
      `${id}: findings still stand; resume ${id} builds and reviews once more, ` +
      `request-spec-changes ${id} sends the spec back`
    );
  }
  if (stage === 'verify' && status === 'needs-human') {
    return (
      `${id}: the merged change is not proven; resume ${id} checks again, ` +
      `finish-unverified ${id} shows the result and closes the job`
    );
  }
  if (stage === 'merge') {
    return (
      `${id}: read the pull request, then merge ${id} (or mark-merged ${id} once ` +
      `it is merged on the host); request-spec-changes ${id} sends the work back`
    );
  }
  return undefined;
}
