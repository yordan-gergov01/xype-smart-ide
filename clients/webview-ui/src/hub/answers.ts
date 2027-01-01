// The hub's JSON (docs/interfaces.md, "event API") to the dashboard's values. Nothing
// unchecked passes; fields the dashboard does not use are dropped.

import { InvalidAnswerError } from './errors.ts';
import { amount, count, day, fields, list, nullable, oneOf, text, time } from './fields.ts';
import {
  EVENT_TYPES,
  RISK_BANDS,
  STAGES,
  STATUSES,
  type Board,
  type CycleTime,
  type EventType,
  type GithubLink,
  type Job,
  type Period,
  type Spend,
  type Spending,
  type Spread,
  type TicketKey,
} from './hub.ts';
import { ID, JIRA_KEY, MODEL, REPOSITORY } from './params.ts';

const TOKEN = /^[\x21-\x7e]{1,4096}$/;
const DAY_MS = 86_400_000;
const MAX_DAYS = 366;

export interface TokenPair {
  readonly access: string;
  readonly refresh: string;
  readonly expiresInSeconds: number;
}

export function readTokens(value: unknown): TokenPair {
  const answer = fields(value, 'tokens');
  return {
    access: text(answer.access_token, 'access_token', TOKEN),
    refresh: text(answer.refresh_token, 'refresh_token', TOKEN),
    expiresInSeconds: count(answer.expires_in, 'expires_in'),
  };
}

export function readBoard(value: unknown): Board {
  const columns = list(fields(value, 'board').columns, 'columns', (item) => {
    const column = fields(item, 'column');
    return {
      stage: oneOf(column.stage, 'stage', STAGES),
      total: count(column.total, 'total'),
      jobs: list(column.jobs, 'jobs', readJob),
    };
  });
  return { columns };
}

export function readJob(value: unknown): Job {
  const job = fields(value, 'job');
  const repository = text(job.repository, 'repository', REPOSITORY);
  const band = (name: string) => nullable(job[name], (item) => oneOf(item, name, RISK_BANDS));
  return {
    id: text(job.id, 'id', ID),
    repository,
    issue: issueOf(job.issue, job.issue_url, repository),
    pr: job.pr === null ? null : link(job.pr, job.pr_url, `${repository}/pull`),
    stage: oneOf(job.stage, 'stage', STAGES),
    status: oneOf(job.status, 'status', STATUSES),
    reviewRound: count(job.review_round, 'review_round'),
    band: band('risk_band') ?? band('rule_band'),
    estimatedCostUsd: amount(job.estimated_cost_usd, 'estimated_cost_usd'),
    createdAt: time(job.created_at, 'created_at'),
    updatedAt: time(job.updated_at, 'updated_at'),
  };
}

/** A number is an issue on GitHub; a text is a Jira key, which comes without an address. */
function issueOf(value: unknown, url: unknown, repository: string): GithubLink | TicketKey {
  if (typeof value !== 'string') return link(value, url, `${repository}/issues`);
  if (url !== null) throw new InvalidAnswerError('link');
  return { key: text(value, 'issue', JIRA_KEY) };
}

/** Accepts one address only: https on github.com, of this job's own repository and number. */
function link(number: unknown, url: unknown, path: string): GithubLink {
  const checked = count(number, 'number');
  const expected = `https://github.com/${path}/${String(checked)}`;
  if (url !== expected) throw new InvalidAnswerError('link');
  return { number: checked, url: expected };
}

export function readPeriod(value: { readonly first?: unknown; readonly last?: unknown }): Period {
  const period = { first: day(value.first, 'first'), last: day(value.last, 'last') };
  const days = (Date.parse(period.last) - Date.parse(period.first)) / DAY_MS;
  if (days < 0 || days >= MAX_DAYS) throw new InvalidAnswerError('last');
  return period;
}

function readSpend(value: unknown): Spend {
  const spend = fields(value, 'spend');
  return {
    runs: count(spend.runs, 'runs'),
    estimatedCostUsd: amount(spend.estimated_cost_usd, 'estimated_cost_usd'),
  };
}

export function readSpending(value: unknown): Spending {
  const answer = fields(value, 'spending');
  return {
    ...readPeriod(answer),
    total: readSpend(answer.total),
    byModel: list(answer.by_model, 'by_model', (item) => ({
      ...readSpend(item),
      model: text(fields(item, 'model').model, 'model', MODEL),
    })),
    byStage: list(answer.by_stage, 'by_stage', (item) => ({
      ...readSpend(item),
      stage: oneOf(fields(item, 'stage').stage, 'stage', STAGES),
    })),
    byDay: list(answer.by_day, 'by_day', (item) => ({
      ...readSpend(item),
      day: day(fields(item, 'day').day, 'day'),
    })),
  };
}

export function readSpread(value: unknown): Spread {
  const spread = fields(value, 'spread');
  return {
    medianSeconds: amount(spread.median_seconds, 'median_seconds'),
    p90Seconds: amount(spread.p90_seconds, 'p90_seconds'),
  };
}

export function readCycleTime(value: unknown): CycleTime {
  const answer = fields(value, 'cycle_time');
  return {
    ...readPeriod(answer),
    jobs: count(answer.jobs, 'jobs'),
    total: nullable(answer.total, readSpread),
    waiting: nullable(answer.waiting, readSpread),
    stages: list(answer.stages, 'stages', (item) => {
      const entry = fields(item, 'stage');
      return {
        stage: oneOf(entry.stage, 'stage', STAGES),
        jobs: count(entry.jobs, 'jobs'),
        working: readSpread(entry.working),
        waiting: readSpread(entry.waiting),
      };
    }),
  };
}

/** Only the type is read: a message says what changed, the reads say how things stand. */
export function readEventType(data: string): EventType {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new InvalidAnswerError('event');
  }
  return oneOf(fields(value, 'event').type, 'type', EVENT_TYPES);
}
