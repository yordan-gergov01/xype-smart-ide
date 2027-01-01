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

/** What a job is about: the number of a GitHub issue, or the key of a Jira ticket (`ABC-12`). */
export type IssueRef = number | string;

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
  readonly issue: IssueRef;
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

const JIRA_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$/;
/**
 * Every job id, for a pattern. A key has a word of its own in front: without it the ticket 12
 * of a Jira project named ISSUE would be the job of GitHub's issue 12.
 */
export const JOB_ID_PATTERN = '(?:issue-[1-9][0-9]{0,9}|jira-[a-z][a-z0-9_]{1,19}-[1-9][0-9]{0,9})';
const JOB_ID = new RegExp(`^${JOB_ID_PATTERN}$`);

export function isJiraKey(value: string): boolean {
  return JIRA_KEY.test(value);
}

/** An issue as people write it: `#5` on GitHub, `ABC-12` in Jira. */
export function issueName(issue: IssueRef): string {
  return typeof issue === 'number' ? `#${String(issue)}` : issue;
}

export function isJobId(value: string): boolean {
  return JOB_ID.test(value);
}

/** Refuses anything else: the id becomes a folder name and a branch name. */
export function assertJobId(value: string): string {
  if (!isJobId(value)) {
    throw new InvalidJobIdError(value);
  }
  return value;
}

/** Jira's keys are all capitals, so nothing is lost in a folder name without them. */
export function jobIdFor(issue: IssueRef): string {
  if (typeof issue === 'number') return assertJobId(`issue-${String(issue)}`);
  if (!isJiraKey(issue)) throw new InvalidJobIdError(issue);
  return assertJobId(`jira-${issue.toLowerCase()}`);
}

export function newJob(issue: IssueRef, now: Date): Job {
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
