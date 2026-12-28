import { InvalidJobIdError } from '#spine/errors.ts';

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

export type Actor = 'spine' | 'human';

export const MAX_REVIEW_ROUNDS = 2;
/** 2 adds `ruleBand`; no real jobs existed before it, so version 1 files are refused. */
export const SCHEMA_VERSION = 2;

export interface HistoryEntry {
  readonly at: string;
  readonly event: string;
  readonly actor: Actor;
  readonly from: Stage;
  readonly to: Stage;
  readonly status: Status;
}

export interface Job {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly id: string;
  readonly issue: number;
  readonly stage: Stage;
  readonly status: Status;
  readonly reviewRound: number;
  /** The band the risk rules gave the diff at the last gate pass; it never drops. */
  readonly ruleBand: RiskBand | null;
  /** The final band from the risk stage; never below `ruleBand`. */
  readonly riskBand: RiskBand | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly history: readonly HistoryEntry[];
}

const JOB_ID = /^issue-([1-9][0-9]{0,9})$/;

export function isJobId(value: string): boolean {
  return JOB_ID.test(value);
}

/** Refuses anything but `issue-<n>`: the id becomes a folder name and a branch name. */
export function assertJobId(value: string): string {
  if (!isJobId(value)) {
    throw new InvalidJobIdError(value);
  }
  return value;
}

export function jobIdFor(issue: number): string {
  return assertJobId(`issue-${String(issue)}`);
}

export function newJob(issue: number, now: Date): Job {
  const at = now.toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: jobIdFor(issue),
    issue,
    stage: 'intake',
    status: 'active',
    reviewRound: 0,
    ruleBand: null,
    riskBand: null,
    createdAt: at,
    updatedAt: at,
    history: [],
  };
}

/** Oldest first; the id breaks ties so every store lists in the same order. */
export function byAge(a: Job, b: Job): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}
