import { DOCUMENTS, JOBS } from 'xype-config';

import { JobFileInvalidError } from '#spine/errors.ts';
import { isRecord, onlyKeys, type Fields } from '#spine/fields.ts';
import {
  RISK_BANDS,
  SCHEMA_VERSION,
  STAGES,
  STATUSES,
  isJiraKey,
  isJobId,
  jobIdFor,
  type Job,
  type RiskBand,
} from '#spine/job.ts';
import { bandRank } from '#spine/risk.ts';
import { EVENT_TYPES } from '#spine/transitions.ts';

const JOB_KEYS = [
  'schemaVersion',
  'id',
  'issue',
  'stage',
  'status',
  'reviewRound',
  'ruleBand',
  'riskBand',
  'createdAt',
  'updatedAt',
  'history',
];
const HISTORY_KEYS = ['at', 'event', 'actor', 'from', 'to', 'status'];

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

/** ISO 8601 in UTC exactly as `Date.toISOString` writes it. */
function isTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString() === value;
}

function isCount(value: unknown, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
}

/** The issue is one, and the id is the one it gives. */
function namesItsIssue({ id, issue }: Fields): boolean {
  if (typeof issue === 'string') return isJiraKey(issue) && id === jobIdFor(issue);
  return isCount(issue, 9_999_999_999) && id === `issue-${String(issue)}`;
}

function historyProblem(entry: unknown, index: number): string | undefined {
  if (!isRecord(entry)) return `history[${String(index)}] is not an object`;
  const ok =
    onlyKeys(entry, HISTORY_KEYS) &&
    isTime(entry.at) &&
    isOneOf(EVENT_TYPES, entry.event) &&
    isOneOf(['spine', 'human'], entry.actor) &&
    isOneOf(STAGES, entry.from) &&
    isOneOf(STAGES, entry.to) &&
    isOneOf(STATUSES, entry.status);
  return ok ? undefined : `history[${String(index)}] has a wrong field`;
}

const CHECKS: readonly (readonly [string, (v: Fields) => boolean])[] = [
  ['schemaVersion', (v) => v.schemaVersion === SCHEMA_VERSION],
  ['id', (v) => typeof v.id === 'string' && isJobId(v.id)],
  ['issue', namesItsIssue],
  ['stage', (v) => isOneOf(STAGES, v.stage)],
  ['status', (v) => isOneOf(STATUSES, v.status)],
  ['reviewRound', (v) => isCount(v.reviewRound, JOBS.maxReviewRounds)],
  ['ruleBand', (v) => v.ruleBand === null || isOneOf(RISK_BANDS, v.ruleBand)],
  ['riskBand', (v) => v.riskBand === null || isOneOf(RISK_BANDS, v.riskBand)],
  // The final band is never below the rule band (ADR-0044), even in a hand-edited file.
  [
    'riskBand',
    (v) =>
      v.riskBand === null ||
      bandRank(v.riskBand as RiskBand) >= bandRank(v.ruleBand as RiskBand | null),
  ],
  ['createdAt', (v) => isTime(v.createdAt)],
  ['updatedAt', (v) => isTime(v.updatedAt)],
  ['history', (v) => Array.isArray(v.history) && v.history.length <= DOCUMENTS.maxHistory],
];

/** Checks the whole shape of a job; returns the first problem found. */
export function jobProblem(value: unknown): string | undefined {
  if (!isRecord(value)) return 'not an object';
  if (!onlyKeys(value, JOB_KEYS)) return 'unknown fields';
  const failed = CHECKS.find(([, ok]) => !ok(value));
  if (failed !== undefined) return `wrong or missing ${failed[0]}`;
  const history = value.history as readonly unknown[];
  for (const [index, entry] of history.entries()) {
    const problem = historyProblem(entry, index);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** Refuses to store a job that could not be read back (rule 02: fail fast at the edge). */
export function assertValidJob(job: Job, path: string): void {
  const problem = jobProblem(job);
  if (problem !== undefined) {
    throw new JobFileInvalidError(path, problem);
  }
}

export function parseJob(text: string, path: string): Job {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new JobFileInvalidError(path, 'not JSON');
  }
  const problem = jobProblem(value);
  if (problem !== undefined) {
    throw new JobFileInvalidError(path, problem);
  }
  return value as Job;
}

export function serializeJob(job: Job): string {
  return `${JSON.stringify(job, null, 2)}\n`;
}
