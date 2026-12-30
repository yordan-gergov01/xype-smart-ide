import type { Job } from '#spine/job.ts';
import { needsAnswers } from '#spine/owner-decisions.ts';
import { REVIEW_EVENTS } from '#spine/transitions.ts';

/** The same for a stage that needs a person and has more than one way on. */
function stuckNote({ id, stage, history }: Job): string | undefined {
  const last = history.at(-1)?.event;
  if (REVIEW_EVENTS.includes(last ?? '')) {
    return (
      `${id}: findings still stand; resume ${id} builds and reviews once more, ` +
      `request-spec-changes ${id} sends the spec back`
    );
  }
  if (last === 'build.disputed') {
    return (
      `${id}: the builder refuses the tests again; request-spec-changes ${id} settles it in ` +
      `the spec, resume ${id} builds once more with the tests as they are`
    );
  }
  if (last === 'limit.reached') {
    return `${id}: the job used up its limits; allow-more ${id} shows them and asks`;
  }
  if (stage === 'gate') {
    return `${id}: resume ${id} runs the checks again without a new build`;
  }
  if (stage === 'verify') {
    return (
      `${id}: the merged change is not proven; resume ${id} checks again, ` +
      `finish-unverified ${id} shows the result and closes the job`
    );
  }
  return undefined;
}

/** What the person can do next when a run stopped at this job's stage. */
export function stopNote(job: Job): string | undefined {
  const { id, stage, status } = job;
  if (stage === 'spec-approval') {
    return `${id}: the spec waits; approve-spec ${id} shows it and asks`;
  }
  if (needsAnswers(job)) {
    return `${id}: intake has questions; resume ${id} shows them and takes your answers`;
  }
  if (status === 'needs-human') return stuckNote(job);
  if (stage === 'merge') {
    return (
      `${id}: read the pull request, then merge ${id} (or mark-merged ${id} once ` +
      `it is merged on the host); request-spec-changes ${id} sends the work back`
    );
  }
  return undefined;
}
