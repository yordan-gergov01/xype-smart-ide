// What the dashboard needs from the hub. The views know only this interface, so the same
// build can run on another transport inside the IDE (ADR-0051).

import type { Params } from './params.ts';
import type { Evaluation, JobRecord, JobsPage, SystemReport } from './reports.ts';

export const STAGES = [
  'intake',
  'spec',
  'spec-approval',
  'tests',
  'build',
  'gate',
  'review',
  'risk',
  'pr',
  'merge',
  'verify',
] as const;
export type Stage = (typeof STAGES)[number];

export const STATUSES = ['active', 'waiting-human', 'needs-human', 'done', 'rejected'] as const;
export type Status = (typeof STATUSES)[number];

export const RISK_BANDS = ['low', 'medium', 'high'] as const;
export type RiskBand = (typeof RISK_BANDS)[number];

export const EVENT_TYPES = [
  'job.created',
  'job.transition',
  'agent.finished',
  'verdict.recorded',
  'checks.finished',
  'trouble.recorded',
  'findings.settled',
  'answer.checked',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** An issue or a pull request; `url` is always https on github.com. */
export interface GithubLink {
  readonly number: number;
  readonly url: string;
}

/** A Jira ticket: its key only, since the hub does not know where it is. */
export interface TicketKey {
  readonly key: string;
}

export interface Job {
  readonly id: string;
  readonly repository: string;
  readonly issue: GithubLink | TicketKey;
  readonly pr: GithubLink | null;
  readonly stage: Stage;
  readonly status: Status;
  readonly reviewRound: number;
  /** The assessed band, or before that the band of the rules. */
  readonly band: RiskBand | null;
  readonly estimatedCostUsd: number;
  readonly createdAt: Date;
  /** When the job entered its stage and status. */
  readonly updatedAt: Date;
}

export interface BoardColumn {
  readonly stage: Stage;
  /** May be more than `jobs`: the hub sends the newest ones. */
  readonly total: number;
  readonly jobs: readonly Job[];
}

export interface Board {
  readonly columns: readonly BoardColumn[];
}

/** Whole UTC days, both included, as `YYYY-MM-DD`. */
export interface Period {
  readonly first: string;
  readonly last: string;
}

export interface Spend {
  readonly runs: number;
  readonly estimatedCostUsd: number;
}

export interface Spending extends Period {
  readonly total: Spend;
  readonly byModel: readonly (Spend & { readonly model: string })[];
  readonly byStage: readonly (Spend & { readonly stage: Stage })[];
  /** Only the days with runs. */
  readonly byDay: readonly (Spend & { readonly day: string })[];
}

/** The median and the 90th percentile over the jobs. */
export interface Spread {
  readonly medianSeconds: number;
  readonly p90Seconds: number;
}

export interface StageTime {
  readonly stage: Stage;
  readonly jobs: number;
  readonly working: Spread;
  readonly waiting: Spread;
}

export interface CycleTime extends Period {
  readonly jobs: number;
  /** Null when no job was merged in the period. */
  readonly total: Spread | null;
  readonly waiting: Spread | null;
  readonly stages: readonly StageTime[];
}

export type ReportName = 'evaluation' | 'system';

export interface Credentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** `ready` comes first; then one item per factory event, in the hub's order. */
export type LiveItem = 'ready' | EventType;

export interface Hub {
  /** `SignInRefusedError` for wrong credentials; `SignedOutError` if overtaken by another. */
  signIn(credentials: Credentials): Promise<void>;
  signOut(): void;
  signedIn(): boolean;
  /** Calls back when `signedIn` changes, whatever caused it; returns the unsubscribe. */
  onSession(listener: () => void): () => void;

  // Every read fails with a `HubError`, or with the signal's reason once it is aborted.
  board(signal: AbortSignal): Promise<Board>;
  spending(period: Period, signal: AbortSignal): Promise<Spending>;
  cycleTime(period: Period, signal: AbortSignal): Promise<CycleTime>;
  evaluation(asked: Params, signal: AbortSignal): Promise<Evaluation>;
  system(asked: Params, signal: AbortSignal): Promise<SystemReport>;
  /** The jobs behind a number of a report: the report's own parameters and the number. */
  jobsBehind(report: ReportName, asked: Params, signal: AbortSignal): Promise<JobsPage>;
  /** One job with its whole history; `NotFoundError` when the team has no such job. */
  job(id: string, signal: AbortSignal): Promise<JobRecord>;
  /** The team's events from now on. It ends from time to time; the caller opens it again. */
  follow(signal: AbortSignal): AsyncIterable<LiveItem>;
}
