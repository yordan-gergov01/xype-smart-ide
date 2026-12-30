// The hub's reports and job histories to the dashboard's values, checked field by field.

import { readJob, readPeriod, readSpread } from './answers.ts';
import { InvalidAnswerError } from './errors.ts';
import {
  amount,
  count,
  day,
  fields,
  list,
  nullable,
  oneOf,
  text,
  time,
  yes,
  type Fields,
} from './fields.ts';
import { RISK_BANDS, STAGES, STATUSES } from './hub.ts';
import { ID, MODEL, REPOSITORY } from './params.ts';
import {
  MEASURES,
  SIGNS,
  type AgentVersion,
  type AgentWork,
  type Evaluation,
  type HistoryEntry,
  type JobResults,
  type JobsPage,
  type LensWork,
  type MergedWork,
  type RunUse,
  type Share,
  type SystemReport,
} from './reports.ts';

const NAME = /^[a-z][a-z_.-]{0,39}$/;
const DIGEST = /^[0-9a-f]{12}$/;
const POSITION = /^\d{1,18}$/;

const name = (from: Fields, field: string): string => text(from[field], field, NAME);
const counted = (from: Fields, field: string): number => count(from[field], field);
const amountOf = (from: Fields, field: string): number => amount(from[field], field);
const known = (from: Fields, field: string): number | null =>
  nullable(from[field], (item) => amount(item, field));

/** One value per word of a vocabulary; none may be missing. */
function perWord<Word extends string, T>(
  value: unknown,
  what: string,
  words: readonly Word[],
  read: (value: unknown) => T,
): Readonly<Record<Word, T>> {
  const all = fields(value, what);
  return Object.fromEntries(words.map((word) => [word, read(all[word])])) as Record<Word, T>;
}

/** Counts by a word the page only shows. */
function counts(value: unknown, what: string): Readonly<Record<string, number>> {
  const all = Object.entries(fields(value, what));
  return Object.fromEntries(all.map(([word, item]) => [text(word, what, NAME), count(item, what)]));
}

function readShare(value: unknown): Share {
  const share = fields(value, 'share');
  const read = { hits: counted(share, 'hits'), of: counted(share, 'of') };
  if (read.hits > read.of) throw new InvalidAnswerError('hits');
  return read;
}

function readMergedWork(value: unknown): MergedWork {
  const work = fields(value, 'merged_work');
  return {
    jobs: counted(work, 'jobs'),
    turns: amountOf(work, 'turns'),
    agentSeconds: amountOf(work, 'agent_seconds'),
    estimatedCostUsd: amountOf(work, 'estimated_cost_usd'),
  };
}

function readResults(value: unknown): JobResults {
  const jobs = fields(value, 'jobs');
  return {
    merged: counted(jobs, 'merged'),
    rejected: counted(jobs, 'rejected'),
    shares: perWord(jobs.shares, 'shares', MEASURES, readShare),
    extraBuilds: counted(jobs, 'extra_builds'),
    mergedWork: nullable(jobs.merged_work, readMergedWork),
    rejectedCostUsd: known(jobs, 'rejected_cost_usd'),
  };
}

function readUse(value: unknown): RunUse {
  const use = fields(value, 'use');
  return {
    counted: counted(use, 'counted'),
    tools: nullable(use.tools, (item) => counts(item, 'tools')),
    busy: nullable(use.busy, (item) => counts(item, 'busy')),
    tokensTold: counted(use, 'tokens_told'),
    tokens: nullable(use.tokens, (item) => counts(item, 'tokens')),
    boxesTold: counted(use, 'boxes_told'),
    peakMb: known(use, 'peak_mb'),
    cpuSeconds: known(use, 'cpu_seconds'),
  };
}

function readAgent(value: unknown): AgentWork {
  const work = fields(value, 'agent');
  return {
    agent: name(work, 'agent'),
    runs: counted(work, 'runs'),
    failed: counted(work, 'failed'),
    usedUp: counted(work, 'used_up'),
    noProgress: readShare(work.no_progress),
    accepted: readShare(work.accepted),
    medianTurns: amountOf(work, 'median_turns'),
    medianSeconds: amountOf(work, 'median_seconds'),
    estimatedCostUsd: amountOf(work, 'estimated_cost_usd'),
    use: readUse(work.use),
  };
}

function readVersion(value: unknown): AgentVersion {
  const version = fields(value, 'version');
  return {
    agent: name(version, 'agent'),
    model: text(version.model, 'model', MODEL),
    instructions: nullable(version.instructions, (item) => text(item, 'instructions', DIGEST)),
    first: day(version.first, 'first'),
    last: day(version.last, 'last'),
    runs: counted(version, 'runs'),
    failed: counted(version, 'failed'),
    medianTurns: amountOf(version, 'median_turns'),
    medianSeconds: amountOf(version, 'median_seconds'),
    medianCostUsd: amountOf(version, 'median_cost_usd'),
  };
}

function readFindings(found: Fields) {
  return {
    blockers: counted(found, 'blockers'),
    majors: counted(found, 'majors'),
    minors: counted(found, 'minors'),
    refuted: counted(found, 'refuted'),
  };
}

function readLens(value: unknown): LensWork {
  const work = fields(value, 'lens');
  return {
    lens: name(work, 'lens'),
    changes: readShare(work.changes),
    findings: nullable(work.findings, (item) => {
      const found = fields(item, 'findings');
      return { reviews: counted(found, 'reviews'), ...readFindings(found) };
    }),
  };
}

const repositories = (value: unknown): readonly string[] =>
  list(value, 'repositories', (item) => text(item, 'repository', REPOSITORY));

export function readEvaluation(value: unknown): Evaluation {
  const answer = fields(value, 'evaluation');
  const checks = fields(answer.checks, 'checks');
  const choices = fields(answer.choices, 'choices');
  return {
    ...readPeriod(answer),
    jobs: readResults(answer.jobs),
    before: readResults(answer.before),
    weeks: list(answer.weeks, 'weeks', (item) => ({
      ...readResults(item),
      monday: day(fields(item, 'week').monday, 'monday'),
    })),
    checks: {
      passed: counted(checks, 'passed'),
      failed: counted(checks, 'failed'),
      timedOut: counted(checks, 'timed_out'),
      stopped: counted(checks, 'stopped'),
    },
    agents: list(answer.agents, 'agents', readAgent),
    versions: list(answer.versions, 'versions', readVersion),
    lenses: list(answer.lenses, 'lenses', readLens),
    choices: {
      repositories: repositories(choices.repositories),
      models: list(choices.models, 'models', (item) => text(item, 'model', MODEL)),
    },
  };
}

export function readSystem(value: unknown): SystemReport {
  const answer = fields(value, 'system');
  return {
    ...readPeriod(answer),
    stages: list(answer.stages, 'stages', (item) => {
      const load = fields(item, 'stage');
      return {
        stage: oneOf(load.stage, 'stage', STAGES),
        jobs: counted(load, 'jobs'),
        active: readSpread(load.active),
        waiting: readSpread(load.waiting),
      };
    }),
    queue: list(answer.queue, 'queue', (item) => {
      const queued = fields(item, 'queued');
      return {
        stage: oneOf(queued.stage, 'stage', STAGES),
        status: oneOf(queued.status, 'status', STATUSES),
        jobs: counted(queued, 'jobs'),
        oldest: time(queued.oldest, 'oldest').toISOString(),
      };
    }),
    signs: perWord(answer.signs, 'signs', SIGNS, (item) => {
      const sign = fields(item, 'sign');
      return {
        times: counted(sign, 'times'),
        jobs: counted(sign, 'jobs'),
        of: nullable(sign.of, (of) => count(of, 'of')),
      };
    }),
    repeated: nullable(answer.repeated, (item) => counts(item, 'repeated')),
    medianInstallSeconds: known(answer, 'median_install_seconds'),
    repositories: repositories(answer.repositories),
  };
}

export function readJobsPage(value: unknown): JobsPage {
  const page = fields(value, 'jobs');
  return {
    jobs: list(page.jobs, 'jobs', readJob),
    next: nullable(page.next, (item) => text(item, 'next', ID)),
  };
}

const sumOf = (value: unknown, what: string): number | null =>
  nullable(value, (item) => Object.values(counts(item, what)).reduce((all, n) => all + n, 0));

const secondsOf = (entry: Fields): number => counted(entry, 'duration_ms') / 1000;

const ENTRIES: Readonly<Record<HistoryEntry['type'], (entry: Fields) => object>> = {
  'job.created': () => ({}),
  'job.transition': (entry) => ({
    name: name(entry, 'name'),
    actor: name(entry, 'actor'),
    fromStage: oneOf(entry.from_stage, 'from_stage', STAGES),
    toStage: oneOf(entry.to_stage, 'to_stage', STAGES),
    toStatus: oneOf(entry.to_status, 'to_status', STATUSES),
    seconds: secondsOf(entry),
    reviewRound: counted(entry, 'review_round'),
    band: nullable(entry.band, (item) => oneOf(item, 'band', RISK_BANDS)),
  }),
  'agent.finished': (entry) => ({
    agent: name(entry, 'agent'),
    model: text(entry.model, 'model', MODEL),
    outcome: name(entry, 'outcome'),
    isError: yes(entry.is_error, 'is_error'),
    turns: counted(entry, 'turns'),
    seconds: secondsOf(entry),
    estimatedCostUsd: amountOf(entry, 'estimated_cost_usd'),
    toolCalls: sumOf(entry.tools, 'tools'),
    tokens: sumOf(entry.tokens, 'tokens'),
    peakMb: nullable(entry.box, (item) => known(fields(item, 'box'), 'peak_mb')),
  }),
  'checks.finished': (entry) => ({ outcome: name(entry, 'outcome'), seconds: secondsOf(entry) }),
  'trouble.recorded': (entry) => ({ trouble: name(entry, 'trouble') }),
  'verdict.recorded': (entry) => ({ lens: name(entry, 'lens'), verdict: name(entry, 'verdict') }),
  'findings.settled': (entry) => ({ lens: name(entry, 'lens'), ...readFindings(entry) }),
  'answer.checked': (entry) => ({
    agent: name(entry, 'agent'),
    accepted: yes(entry.accepted, 'accepted'),
  }),
};
const ENTRY_TYPES = Object.keys(ENTRIES) as readonly HistoryEntry['type'][];

export interface HistoryPage {
  readonly entries: readonly HistoryEntry[];
  readonly next: string | null;
}

export function readHistory(value: unknown): HistoryPage {
  const page = fields(value, 'history');
  return {
    entries: list(page.entries, 'entries', (item) => {
      const entry = fields(item, 'entry');
      const type = oneOf(entry.type, 'type', ENTRY_TYPES);
      const at = time(entry.at, 'at').toISOString();
      return { type, at, ...ENTRIES[type](entry) } as HistoryEntry;
    }),
    next: nullable(page.next, (item) => text(item, 'next', POSITION)),
  };
}
