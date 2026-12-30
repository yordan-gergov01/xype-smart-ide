// What a person can do with a job now. Only what the page offers is done, and the spine
// decides again when it is.

import { atLimit, canCheckAgain, type JobDetails, type JobSummary } from 'factory-spine';

export const ACTIONS = {
  run: 'Run',
  stop: 'Stop',
  recover: 'Recover',
  approve: 'Approve spec',
  answer: 'Send answers',
  resume: 'Try again',
  'allow-more': 'Allow more',
  'check-again': 'Check again without a build',
  merge: 'Merge',
  check: 'Check before merge',
  'send-back': 'Send back',
  pull: 'Open pull request',
  changes: 'Show code changes',
  'record-merge': 'Record a merge made on GitHub',
  finish: 'Finish without proof',
  cancel: 'Cancel job',
} as const;

export type ActionId = keyof typeof ACTIONS;

/** The actions that send the words written in the job's page. */
export const WITH_TEXT: ReadonlySet<ActionId> = new Set(['answer', 'send-back']);

export function isActionId(value: unknown): value is ActionId {
  return typeof value === 'string' && Object.hasOwn(ACTIONS, value);
}

const WAITING: Readonly<Partial<Record<JobSummary['job']['stage'], readonly ActionId[]>>> = {
  'spec-approval': ['approve'],
  merge: ['merge', 'record-merge'],
};

function nextSteps({ job, needsAnswers }: JobSummary): readonly ActionId[] {
  if (canCheckAgain(job)) return ['run', 'check-again'];
  if (job.status === 'active') return ['run'];
  if (atLimit(job)) return ['allow-more'];
  if (job.status === 'waiting-human') return WAITING[job.stage] ?? [];
  return [needsAnswers ? 'answer' : 'resume'];
}

/** Merged work can no longer be cancelled, only closed without a full check. */
const endOf = ({ job }: JobSummary): ActionId => (job.stage === 'verify' ? 'finish' : 'cancel');

/** The next step comes first; a running or finished job has none. */
export function actionsOf(summary: JobSummary): readonly ActionId[] {
  const { status } = summary.job;
  // Before anything else, the run that was cut off is looked at.
  if (summary.cutOff) return ['recover'];
  if (summary.running || status === 'done' || status === 'rejected') return [];
  // Nothing goes on until a person has looked at what changed.
  const end = endOf(summary);
  if (summary.held !== undefined) return [end];
  return [...nextSteps(summary), ...(summary.canSendSpecBack ? (['send-back'] as const) : []), end];
}

/**
 * Every button of the job's page, with the ones that only show something before the last.
 * `canStop`: the job runs, and this window started it.
 */
export function offeredActions(
  details: JobDetails,
  { hasChanges, canStop }: { readonly hasChanges: boolean; readonly canStop: boolean },
): readonly ActionId[] {
  const actions = actionsOf(details);
  const end = endOf(details);
  return [
    ...(canStop ? (['stop'] as const) : []),
    ...actions.filter((action) => action !== end),
    // Only where the project names an address for pull requests, while this one can be merged.
    ...(details.preview !== undefined && actions.includes('merge') ? (['check'] as const) : []),
    ...(details.pull === undefined ? [] : (['pull'] as const)),
    ...(hasChanges ? (['changes'] as const) : []),
    ...actions.filter((action) => action === end),
  ];
}
