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

const RUNNING =
  'The factory is working. “Stop” ends the step and keeps the job where it is, so you can start it again later.';
/** Only that program can stop it; its number finds it in the list of the computer's programs. */
function runningElsewhere({ holder }: JobDetails): string {
  if (holder?.elsewhere === true) {
    return 'The job is held by a program in WSL, a container or on another computer. Stop or recover it there. If that system is gone for good, “recover” on the command line names the file to delete.';
  }
  if (holder?.pid === process.pid) return 'A decision is being carried out in this window.';
  const since =
    holder?.since === undefined ? '' : `, since ${new Date(holder.since).toLocaleString()}`;
  const who = holder === undefined ? '' : ` (process ${String(holder.pid)}${since})`;
  return `The factory is working on this job, started in another window or a terminal${who}. It can be stopped only there; a run of a window that was closed ends by itself within about a minute.`;
}
const CUT_OFF =
  'The last run was cut off: the program or the computer ended in the middle of a step. “Recover” checks what that step did and makes the job ready again. It costs nothing.';

export function guideOf(details: JobDetails, canStop = false): string {
  if (details.running) return canStop ? RUNNING : runningElsewhere(details);
  return details.cutOff ? CUT_OFF : guideAtRest(details);
}

function guideAtRest(details: JobDetails): string {
  const { job } = details;
  if (job.status === 'done') return 'This job is finished.';
  if (job.status === 'rejected') return 'This job was stopped and will not go on.';
  if (job.status === 'needs-human') return stuck(details);
  if (job.status === 'waiting-human') return WAITS[job.stage] ?? 'The job waits for you.';
  return `Ready to go on with: ${STAGE_NAMES[job.stage] ?? job.stage}. “Run” shows the models and the cost limits before it starts.`;
}
