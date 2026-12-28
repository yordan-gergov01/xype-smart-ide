// What the person does now with a job, in a sentence or two.

import type { JobDetails, Stage } from 'factory-spine';

import { STAGE_NAMES } from './board.ts';

const WAITS: Readonly<Partial<Record<Stage, string>>> = {
  'spec-approval':
    'Read the spec. Approve it, or write what should change and send it back. Nothing is built before you approve.',
  merge:
    'The pull request is ready. Read the evidence and the code changes, then merge it or send the work back.',
};

function stuck({ job, needsAnswers }: JobDetails): string {
  const last = job.history.at(-1)?.event;
  if (needsAnswers) return 'The factory has questions about the task. Your answers let it go on.';
  if (last === 'verify.failed') {
    return 'The change is merged, but not every criterion was seen to work in a browser. Read the browser checks, then try again or finish without proof.';
  }
  if (last === 'review.changes' || last === 'review.tests-weak') {
    return 'Reviewers still ask for changes after the last round. Read the reviews: “Try again” works on them and reviews once more, “Send back” changes the spec.';
  }
  if (last === 'build.disputed') {
    return 'The builder says for the second time that a test does not fit the spec. Read “Refused tests” and “Tests”: “Send back” settles it in the spec, “Try again” builds once more with the tests as they are.';
  }
  return 'The factory stopped here and needs you. The last problem says why; once it is solved, try again.';
}

export function guideOf(details: JobDetails): string {
  const { job, running } = details;
  if (running) {
    return 'The factory is working; the job runs in the terminal. If nothing runs there any more, delete the job’s run.lock file, then Run continues it.';
  }
  if (job.status === 'done') return 'This job is finished.';
  if (job.status === 'rejected') return 'This job was stopped and will not go on.';
  if (job.status === 'needs-human') return stuck(details);
  if (job.status === 'waiting-human') return WAITS[job.stage] ?? 'The job waits for you.';
  return `Ready to go on with: ${STAGE_NAMES[job.stage] ?? job.stage}. “Run” shows the models and the cost limits before it starts.`;
}
