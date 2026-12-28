import { firstLeft, has, hitLimit, stopsOf, type JobRecord } from '#spine/scores.ts';
import { REVIEW_EVENTS } from '#spine/transitions.ts';

/** What can go wrong in a job, told from its record by code and never by an agent. */
export const SIGNALS = {
  'spec-sent-back': 'a person sent the first spec back',
  'checks-failed': 'the first build failed the checks',
  'review-sent-back': 'the first review asked for changes',
  'tests-disputed': 'the builder refused the tests it was given',
  'findings-refuted': 'reviewers raised blockers or majors that were refuted',
  'limit-reached': 'an agent used up its turns or its budget',
  'needed-person': 'the job stopped until a person stepped in',
  'verify-failed': 'not every criterion was proven after the merge',
} as const;
export type Signal = keyof typeof SIGNALS;
export const SIGNAL_NAMES = Object.keys(SIGNALS) as readonly Signal[];

/** Fewer jobs than this may be one odd issue, not a habit of the factory. */
export const MIN_JOBS = 2;

/**
 * Asked of the same record as the scores, but only for what the words above say: a stage that
 * broke down or a job that was cancelled is no failed check and no critical review.
 */
const SHOWS: Readonly<Record<Signal, (record: JobRecord) => boolean>> = {
  'spec-sent-back': ({ job }) => firstLeft(job, 'spec-approval') === 'spec.changes-requested',
  'checks-failed': ({ job }) => firstLeft(job, 'gate') === 'gate.failed',
  'review-sent-back': ({ job }) => REVIEW_EVENTS.includes(firstLeft(job, 'review') ?? ''),
  'tests-disputed': ({ job }) => has(job, 'build.disputed'),
  'findings-refuted': ({ reviews }) => reviews.lenses.some((lens) => lens.refuted > 0),
  'limit-reached': ({ runs }) => runs.some(hitLimit),
  'needed-person': ({ job }) => stopsOf(job) > 0,
  'verify-failed': ({ job }) => has(job, 'verify.failed'),
};

export type SignalJobs = ReadonlyMap<Signal, readonly string[]>;

/** The signals that at least `MIN_JOBS` jobs show, each with those jobs. */
export function signalsOf(records: readonly JobRecord[]): SignalJobs {
  const all = SIGNAL_NAMES.map(
    (signal) => [signal, records.filter(SHOWS[signal]).map(({ job }) => job.id)] as const,
  );
  return new Map(all.filter(([, jobs]) => jobs.length >= MIN_JOBS));
}
