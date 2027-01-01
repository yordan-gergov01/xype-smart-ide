import {
  RISK_BANDS as SPINE_BANDS,
  STAGES as SPINE_STAGES,
  STATUSES as SPINE_STATUSES,
} from 'factory-spine';
import { describe, expect, test } from 'vitest';

import { readBoard, readCycleTime, readEventType, readSpending, readTokens } from './answers.ts';
import { InvalidAnswerError } from './errors.ts';
import { readEvaluation, readHistory, readSystem } from './report-answers.ts';
import { RISK_BANDS, STAGES, STATUSES } from './hub.ts';
import {
  ANSWERS,
  NO_CYCLE_TIME,
  SAMPLE_BOARD,
  SAMPLE_CYCLE_TIME,
  SAMPLE_SPENDING,
} from './testing/samples.ts';

const merging = ANSWERS.board.columns.find(({ stage }) => stage === 'merge')?.jobs[0];
const boardWith = (change: object) => ({
  columns: [{ stage: 'merge', total: 1, jobs: [{ ...merging, ...change }] }],
});

test("the vocabularies are the spine's", () => {
  expect(STAGES).toEqual(SPINE_STAGES);
  expect(STATUSES).toEqual(SPINE_STATUSES);
  expect(RISK_BANDS).toEqual(SPINE_BANDS);
});

test("the hub's own answers are read", () => {
  expect(SAMPLE_BOARD.columns.map(({ stage }) => stage)).toEqual([...STAGES]);
  expect(SAMPLE_BOARD.columns.flatMap(({ jobs }) => jobs).at(-1)).toMatchObject({
    repository: 'acme/shop',
    issue: { number: 3, url: 'https://github.com/acme/shop/issues/3' },
    pr: { number: 52, url: 'https://github.com/acme/shop/pull/52' },
    status: 'waiting-human',
    band: 'high',
    estimatedCostUsd: 3.75,
    updatedAt: new Date('2026-12-20T08:00:00Z'),
  });
  expect(SAMPLE_SPENDING.total).toEqual({ runs: 20, estimatedCostUsd: 19.012 });
  expect(SAMPLE_CYCLE_TIME.total).toEqual({ medianSeconds: 6000, p90Seconds: 6000 });
  expect(NO_CYCLE_TIME).toMatchObject({ jobs: 0, total: null, stages: [] });
});

test('the band of the rules counts until the risk is assessed', () => {
  const board = readBoard(boardWith({ risk_band: null }));
  expect(board.columns[0]?.jobs[0]?.band).toBe('medium');
});

test('a Jira ticket comes with its name alone', () => {
  const board = readBoard(boardWith({ issue: 'ABC-12', issue_url: null }));
  expect(board.columns[0]?.jobs[0]?.issue).toEqual({ key: 'ABC-12' });
});

describe('a job is refused', () => {
  test.each([
    ['a link to another host', { issue_url: 'https://github.com.evil.example/acme/shop/issues/3' }],
    ['a script link', { issue_url: 'javascript:alert(1)' }],
    ['a Jira ticket with a link', { issue: 'ABC-12' }],
    ['a ticket with words', { issue: 'Fix the login', issue_url: null }],
    ['a plain http link', { pr_url: 'http://github.com/acme/shop/pull/52' }],
    ['a link to another repository', { pr_url: 'https://github.com/acme/other/pull/52' }],
    ['a missing link', { pr_url: null }],
    ['a repository that climbs', { repository: 'acme/..' }],
    ['a stage nobody knows', { stage: 'deploy' }],
    ['a cost that is no amount', { estimated_cost_usd: -1 }],
    ['a time without an offset', { updated_at: '2026-12-20T08:00:00' }],
  ])('%s', (_name, change) => {
    expect(() => readBoard(boardWith(change))).toThrow(InvalidAnswerError);
  });
});

test('a refusal never repeats the value', () => {
  expect(() => readBoard(boardWith({ stage: 'private-text' }))).toThrow(/stage$/);
});

test.each([
  ['spending', () => readSpending({ ...ANSWERS.spending, first: '2026-02-31' })],
  ['spending', () => readSpending({ ...ANSWERS.spending, first: '1900-01-01' })],
  ['spending', () => readSpending({ ...ANSWERS.spending, first: '2026-12-21' })],
  ['cycle time', () => readCycleTime({ ...ANSWERS.cycle_time, jobs: 1.5 })],
  [
    'a share above the whole',
    () =>
      readEvaluation({
        ...ANSWERS.evaluation,
        lenses: [{ lens: 'code', changes: { hits: 2, of: 1 }, findings: null }],
      }),
  ],
  [
    'a measure left out',
    () => {
      const jobs = { ...ANSWERS.evaluation.jobs, shares: {} };
      return readEvaluation({ ...ANSWERS.evaluation, jobs });
    },
  ],
  ['a sign left out', () => readSystem({ ...ANSWERS.system, signs: {} })],
  [
    'an entry nobody knows',
    () => readHistory({ entries: [{ type: 'job.note', at: '2026-12-01T09:00:00Z' }], next: null }),
  ],
  [
    'a name that is text',
    () =>
      readEvaluation({
        ...ANSWERS.evaluation,
        agents: [{ ...ANSWERS.evaluation.agents[0], agent: 'src/pay.ts' }],
      }),
  ],
  ['board', () => readBoard([])],
  ['board', () => readBoard({ columns: {} })],
  ['event', () => readEventType('{')],
  ['tokens', () => readTokens({ access_token: 'a b', refresh_token: 'c', expires_in: 900 })],
])('an answer of another shape is refused: %s', (_name, read) => {
  expect(read).toThrow(InvalidAnswerError);
});
