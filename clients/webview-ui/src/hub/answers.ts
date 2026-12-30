// The hub's JSON (docs/interfaces.md, "event API") to the dashboard's values. Nothing
// unchecked passes; fields the dashboard does not use are dropped.

import { InvalidAnswerError } from './errors.ts';
import { amount, count, day, fields, list, nullable, oneOf, text, time } from './fields.ts';
import {
  EVENT_TYPES,
  RISK_BANDS,
  STAGES,
  STATUSES,
  type AgentWork,
  type Board,
  type CycleTime,
  type Evaluation,
  type EventType,
  type GithubLink,
  type Job,
  type JobResults,
  type LensWork,
  type MergedWork,
  type Period,
  type Share,
  type Spend,
  type Spending,
  type Spread,
} from './hub.ts';

const ID = /^[0-9a-f-]{36}$/;
// As the hub checks them when a spine reports (`REPOSITORY_PATTERN`, `MODEL_PATTERN`).
const REPOSITORY = /^[a-z0-9_-]{1,39}\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/;
const MODEL = /^(claude-[a-z0-9.-]{1,56}|fable|opus|sonnet|haiku|other)$/;
const NAME = /^[a-z][a-z-]{0,31}$/;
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

function readJob(value: unknown): Job {
  const job = fields(value, 'job');
  const repository = text(job.repository, 'repository', REPOSITORY);
  const band = (name: string) => nullable(job[name], (item) => oneOf(item, name, RISK_BANDS));
  return {
    id: text(job.id, 'id', ID),
    repository,
    issue: link(job.issue, job.issue_url, `${repository}/issues`),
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

/** Accepts one address only: https on github.com, of this job's own repository and number. */
function link(number: unknown, url: unknown, path: string): GithubLink {
  const checked = count(number, 'number');
  const expected = `https://github.com/${path}/${String(checked)}`;
  if (url !== expected) throw new InvalidAnswerError('link');
  return { number: checked, url: expected };
}

function readPeriod(value: { readonly first?: unknown; readonly last?: unknown }): Period {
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

function readSpread(value: unknown): Spread {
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

function readShare(value: unknown): Share {
  const share = fields(value, 'share');
  const read = { hits: count(share.hits, 'hits'), of: count(share.of, 'of') };
  if (read.hits > read.of) throw new InvalidAnswerError('hits');
  return read;
}

function readResults(value: unknown): JobResults {
  const jobs = fields(value, 'jobs');
  const firstTime = fields(jobs.first_time, 'first_time');
  return {
    merged: count(jobs.merged, 'merged'),
    rejected: count(jobs.rejected, 'rejected'),
    firstTime: {
      spec: readShare(firstTime.spec),
      checks: readShare(firstTime.checks),
      review: readShare(firstTime.review),
    },
    untouched: readShare(jobs.untouched),
    stopped: readShare(jobs.stopped),
    rebuilt: readShare(jobs.rebuilt),
    extraBuilds: count(jobs.extra_builds, 'extra_builds'),
    escaped: readShare(jobs.escaped),
  };
}

function readMergedWork(value: unknown): MergedWork {
  const work = fields(value, 'merged_work');
  return {
    jobs: count(work.jobs, 'jobs'),
    turns: amount(work.turns, 'turns'),
    agentSeconds: amount(work.agent_seconds, 'agent_seconds'),
    estimatedCostUsd: amount(work.estimated_cost_usd, 'estimated_cost_usd'),
  };
}

function readAgent(value: unknown): AgentWork {
  const work = fields(value, 'agent');
  return {
    agent: text(work.agent, 'agent', NAME),
    runs: count(work.runs, 'runs'),
    failed: count(work.failed, 'failed'),
    usedUp: count(work.used_up, 'used_up'),
    noProgress: readShare(work.no_progress),
    accepted: readShare(work.accepted),
    medianTurns: amount(work.median_turns, 'median_turns'),
    medianSeconds: amount(work.median_seconds, 'median_seconds'),
    estimatedCostUsd: amount(work.estimated_cost_usd, 'estimated_cost_usd'),
  };
}

function readLens(value: unknown): LensWork {
  const work = fields(value, 'lens');
  return {
    lens: text(work.lens, 'lens', NAME),
    changes: readShare(work.changes),
    findings: nullable(work.findings, (item) => {
      const found = fields(item, 'findings');
      return {
        reviews: count(found.reviews, 'reviews'),
        blockers: count(found.blockers, 'blockers'),
        majors: count(found.majors, 'majors'),
        minors: count(found.minors, 'minors'),
        refuted: count(found.refuted, 'refuted'),
      };
    }),
  };
}

export function readEvaluation(value: unknown): Evaluation {
  const answer = fields(value, 'evaluation');
  const checks = fields(answer.checks, 'checks');
  return {
    ...readPeriod(answer),
    jobs: readResults(answer.jobs),
    mergedWork: nullable(answer.merged_work, readMergedWork),
    rejectedCostUsd: nullable(answer.rejected_cost_usd, (item) =>
      amount(item, 'rejected_cost_usd'),
    ),
    checks: {
      passed: count(checks.passed, 'passed'),
      failed: count(checks.failed, 'failed'),
      timedOut: count(checks.timed_out, 'timed_out'),
      stopped: count(checks.stopped, 'stopped'),
    },
    agents: list(answer.agents, 'agents', readAgent),
    lenses: list(answer.lenses, 'lenses', readLens),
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
