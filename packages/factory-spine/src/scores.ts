import type { Job, Stage } from '#spine/job.ts';
import type { LensTally } from '#spine/review-docs.ts';
import type { ReviewTally } from '#spine/review-tally.ts';
import type { RunLine } from '#spine/run-lines.ts';
import { usedUp } from '#spine/runner.ts';
import type { EventType } from '#spine/transitions.ts';

/** What the scores are made of: one job's record, as the spine wrote it. */
export interface JobRecord {
  readonly job: Job;
  readonly runs: readonly RunLine[];
  readonly reviews: ReviewTally;
}

/** `hits` of the `of` jobs that got that far; nothing is said when `of` is 0. */
export interface Share {
  readonly hits: number;
  readonly of: number;
}

export interface AgentScore {
  readonly agent: string;
  readonly runs: number;
  readonly failed: number;
  /** Runs that ended because they used up their turns or their budget. */
  readonly hitLimit: number;
  readonly medianTurns: number;
  readonly costUsd: number;
}

export interface LensScore extends Pick<LensTally, 'lens' | 'refuted' | 'minors'> {
  readonly reviews: number;
  /** Blockers and majors. */
  readonly raised: number;
}

export interface Scores {
  readonly jobs: number;
  readonly merged: number;
  /** Refused by intake or cancelled. */
  readonly stopped: number;
  readonly specFirstTime: Share;
  readonly gateFirstTime: Share;
  readonly reviewFirstTime: Share;
  /** Merged with no other word from a person than the approval and the merge. */
  readonly mergedUntouched: Share;
  /** Times a job stopped until a person stepped in, the approval and the merge aside. */
  readonly stops: number;
  /** Undefined while nothing is merged. */
  readonly medianMergedUsd: number | undefined;
  readonly stoppedUsd: number;
  readonly agents: readonly AgentScore[];
  readonly lenses: readonly LensScore[];
  readonly unreadRounds: number;
}

export const hitLimit = (run: RunLine): boolean => usedUp(run.subtype);

const sum = (values: readonly number[]): number => values.reduce((all, value) => all + value, 0);

/** The middle value, or the mean of the two in the middle; undefined without any. */
function median(values: readonly number[]): number | undefined {
  const sorted = [...values].sort((a, b) => a - b);
  const low = sorted[Math.floor((sorted.length - 1) / 2)];
  const high = sorted[Math.floor(sorted.length / 2)];
  return low === undefined || high === undefined ? undefined : (low + high) / 2;
}

export const has = (job: Job, type: EventType): boolean =>
  job.history.some((h) => h.event === type);

/** Times the job stopped until a person stepped in, the approval and the merge aside. */
export const stopsOf = (job: Job): number =>
  job.history.filter((h) => h.status === 'needs-human').length;

/** What a person decides about a job that did not go on by itself. */
const HELPED: readonly EventType[] = [
  'resume',
  'spec.changes-requested',
  'limit.raised',
  'checks.again',
];

const share = (jobs: readonly Job[], good: (job: Job) => boolean): Share => ({
  hits: jobs.filter(good).length,
  of: jobs.length,
});

/** How the job first left `stage`; undefined while it never did. */
export const firstLeft = (job: Job, stage: Stage): string | undefined =>
  job.history.find((h) => h.from === stage)?.event;

/** Of the jobs that left `stage` at least once, those that first left it with `good`. */
function firstTime(jobs: readonly Job[], stage: Stage, good: EventType): Share {
  const firsts = jobs.flatMap((job) => firstLeft(job, stage) ?? []);
  return { hits: firsts.filter((event) => event === good).length, of: firsts.length };
}

const costOf = ({ runs }: JobRecord): number => sum(runs.map((run) => run.costUsd));

function agentScores(records: readonly JobRecord[]): readonly AgentScore[] {
  const all = records.flatMap((record) => record.runs);
  return [...new Set(all.map((run) => run.agent))].map((agent) => {
    const runs = all.filter((run) => run.agent === agent);
    return {
      agent,
      runs: runs.length,
      failed: runs.filter((run) => run.isError).length,
      hitLimit: runs.filter(hitLimit).length,
      medianTurns: median(runs.map((run) => run.turns)) ?? 0,
      costUsd: sum(runs.map((run) => run.costUsd)),
    };
  });
}

function lensScores(records: readonly JobRecord[]): readonly LensScore[] {
  const all = records.flatMap((record) => record.reviews.lenses);
  return [...new Set(all.map((tally) => tally.lens))].map((lens) => {
    const own = all.filter((tally) => tally.lens === lens);
    return {
      lens,
      reviews: own.length,
      raised: sum(own.map((tally) => tally.blockers + tally.majors)),
      refuted: sum(own.map((tally) => tally.refuted)),
      minors: sum(own.map((tally) => tally.minors)),
    };
  });
}

/**
 * How well the factory works, counted from the jobs' records. Counts only: no weights and no
 * total score, because a number a person cannot trace back to jobs invites tuning for it.
 */
export function scoresOf(records: readonly JobRecord[]): Scores {
  const jobs = records.map((record) => record.job);
  const merged = records.filter(({ job }) => has(job, 'merge.done'));
  const stopped = records.filter(({ job }) => job.status === 'rejected');
  return {
    jobs: jobs.length,
    merged: merged.length,
    stopped: stopped.length,
    specFirstTime: firstTime(jobs, 'spec-approval', 'spec.approved'),
    gateFirstTime: firstTime(jobs, 'gate', 'gate.passed'),
    reviewFirstTime: firstTime(jobs, 'review', 'review.passed'),
    mergedUntouched: share(
      merged.map(({ job }) => job),
      (job) => !HELPED.some((event) => has(job, event)),
    ),
    stops: sum(jobs.map((job) => stopsOf(job))),
    medianMergedUsd: median(merged.map(costOf)),
    stoppedUsd: sum(stopped.map(costOf)),
    agents: agentScores(records),
    lenses: lensScores(records),
    unreadRounds: sum(records.map((record) => record.reviews.unread)),
  };
}
