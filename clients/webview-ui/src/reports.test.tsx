// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { App } from './app.tsx';

import { MemoryHub } from '@/hub/testing/memory-hub.ts';
import {
  NO_EVALUATION,
  NO_SYSTEM,
  SAMPLE_CREDENTIALS,
  SAMPLE_JOBS,
  SAMPLE_RECORD,
} from '@/hub/testing/samples.ts';

let hub: MemoryHub;

beforeEach(async () => {
  hub = new MemoryHub();
  await hub.signIn(SAMPLE_CREDENTIALS);
});
afterEach(cleanup);

function openAt(hash: string): void {
  window.location.hash = hash;
  render(<App host={{ hub, watchTheme: () => () => undefined, sessionNote: '' }} />);
}

const text = (name: string | RegExp) => screen.findByText(name);
const cellsOf = (name: string) =>
  within(screen.getByRole('table', { name }))
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent));
/** What the hub was last asked, without the days. */
const asked = (): string | undefined => hub.asked.at(-1)?.replace(/ ?(?:from|to)=\S+/g, '');
const goes = (link: HTMLElement): string => {
  act(() => {
    fireEvent.click(link);
  });
  return window.location.hash;
};

describe('evaluation', () => {
  test('says of how many each number is, and nothing where nobody counted', async () => {
    openAt('#/evaluation');
    await screen.findByRole('table', { name: 'Agents' });
    const jobs = cellsOf('How the jobs went').map((cells) => cells.slice(0, 3));
    expect(jobs).toContainEqual([
      ...['Checks passed the first time', '2 of 4 (50%)', '1 of 1, too few to compare'],
    ]);
    expect(jobs).toContainEqual([
      ...['Not proven after the merge', '1 of 3 (33%)', '0 of 1, too few to compare'],
    ]);
    expect(cellsOf('Agents')).toContainEqual([
      ...['Builder', '5', '1', '0', '1 of 4', 'Not counted', '12', '2 min', '$10.00'],
    ]);
    expect(cellsOf('What the agents used')).toContainEqual([
      ...['Builder', '4 of 5', '144', '116', '64', '12B', '8K', '40', '812 MB', '4 min'],
    ]);
    expect(cellsOf('What the agents used')).toContainEqual([
      ...['Intake', '0 of 2', ...Array<string>(8).fill('Not counted')],
    ]);
    expect(cellsOf('Models and instructions')[1]).toEqual([
      ...['Builder claude-opus-5-5', '0123456789ab', '1 Dec', '2', '0', '12', '2 min', '$2.00'],
    ]);
    expect(cellsOf('Runs of the checks')).toContainEqual(['Failed', '1 of 8 (13%)']);
    await text('3 of 4 jobs with a known cost');
  });

  test('says when fewer runs told of tokens than of tools', async () => {
    const { agents } = hub.evaluationAnswer;
    const fewer = agents.map((work) => ({ ...work, use: { ...work.use, tokensTold: 1 } }));
    hub.evaluationAnswer = { ...hub.evaluationAnswer, agents: fewer };
    openAt('#/evaluation');
    await screen.findByRole('table', { name: 'What the agents used' });
    const builder = cellsOf('What the agents used').find(([name]) => name === 'Builder');
    expect(builder?.slice(4, 8)).toEqual(['64', '12B (1 run)', '8K (1 run)', '40']);
  });

  test('names signs of a cause, and keeps the judgement of agents apart', async () => {
    openAt('#/evaluation');
    await screen.findByRole('heading', { name: 'Judged by agents' });
    const signs = cellsOf('Signs').map((cells) => cells.slice(-3, -1));
    expect(signs).toContainEqual(['Something around the agents failed', '2 of 3 (67%)']);
    expect(signs).toContainEqual(['A review found the tests weak', '0 of 4 (0%)']);
    expect(cellsOf('Reviews')).toContainEqual([
      ...['Tests', '1 of 1', '1 of 1', '1', '2', '1', '3 of 3'],
    ]);
    await text(/Test coverage/);
  });

  test('what nobody reported is not known, and never nothing', async () => {
    const { evaluationAnswer: known } = hub;
    const [code] = known.lenses;
    if (code === undefined) throw new Error('the sample has a lens');
    const shares = { ...known.jobs.shares, trouble: { hits: 0, of: 0 } };
    hub.evaluationAnswer = {
      ...known,
      jobs: { ...known.jobs, shares, rejectedCostUsd: null },
      lenses: [{ ...code, findings: null }],
    };
    openAt('#/evaluation');
    await screen.findByRole('table', { name: 'Reviews' });
    expect(
      screen.getByText('Refused or cancelled', { selector: 'dt' }).closest('.stat')?.textContent,
    ).toBe('Refused or cancelled1');
    expect(cellsOf('Signs').map((cells) => cells.slice(-3, -1))).toContainEqual([
      ...['Something around the agents failed', 'Not known'],
    ]);
    expect(cellsOf('Reviews')[1]).toEqual([
      ...['Code', '1 of 4', ...Array<string>(5).fill('Not counted')],
    ]);
  });

  test('shows weeks side by side, and which are not whole', async () => {
    const [week] = hub.evaluationAnswer.weeks;
    if (week === undefined) throw new Error('the sample has a week');
    hub.evaluationAnswer = {
      ...hub.evaluationAnswer,
      ...{ first: '2026-11-30', last: '2026-12-10' },
      weeks: [week, { ...week, monday: '2026-12-07', mergedWork: null }],
    };
    openAt('#/evaluation');
    await screen.findByRole('table', { name: 'Week by week' });
    expect(cellsOf('Week by week').slice(1)).toEqual([
      ['30 Nov', '5', '3 of 4', '2 of 4', '3 of 4', '3 of 5', '$3.75'],
      ['7 Dec (part of the week)', '5', '3 of 4', '2 of 4', '3 of 4', '3 of 5', 'Not known'],
    ]);
  });

  test('a period in which no job ended says so', async () => {
    hub.evaluationAnswer = NO_EVALUATION;
    openAt('#/evaluation');
    await text('No job ended in this period.');
  });

  test('a filter is a new question, and stands in the address', async () => {
    openAt('#/evaluation?days=7&agent=builder');
    await screen.findByRole('table', { name: 'Agents' });
    expect(asked()).toBe('evaluation agent=builder');
    await text(/These are the jobs with such a run/);
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'acme/shop' } });
    await waitFor(() => {
      expect(asked()).toBe('evaluation repository=acme/shop agent=builder');
    });
    expect(window.location.hash).toBe('#/evaluation?days=7&agent=builder&repository=acme%2Fshop');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(asked()).toBe('evaluation');
    });
  });

  test('an address with something unknown asks only for the rest', async () => {
    openAt('#/evaluation?days=5&agent=gardener&model=../token&from=2020-01-01&title=x&stage=build');
    await screen.findByRole('table', { name: 'Agents' });
    expect(asked()).toBe('evaluation stage=build');
    expect(screen.getByLabelText<HTMLSelectElement>('Period').value).toBe('30');
  });
});

describe('from a number to its job', () => {
  test('a number leads to its jobs, and a job to all that happened', async () => {
    openAt('#/evaluation?agent=builder');
    const table = await screen.findByRole('table', { name: 'How the jobs went' });
    expect(goes(within(table).getByRole('link', { name: '1 of 3 (33%)' }))).toBe(
      '#/jobs?days=30&report=evaluation&agent=builder&measure=escaped&hit=true',
    );
    await screen.findByRole('heading', { name: 'Not proven after the merge' });
    expect(asked()).toBe('evaluation/jobs agent=builder measure=escaped hit=true');
    goes(screen.getByRole('link', { name: 'The others' }));
    await waitFor(() => {
      expect(asked()).toBe('evaluation/jobs agent=builder measure=escaped hit=false');
    });
    expect(cellsOf('Jobs').map((cells) => [cells[0], cells[4]])).toContainEqual([
      ...['acme/shop #6', 'Not known'],
    ]);
    goes(await screen.findByRole('link', { name: 'acme/shop #2' }));
    await screen.findByRole('table', { name: 'What happened' });
    expect(hub.asked.at(-1)).toBe(`job ${SAMPLE_RECORD.job.id}`);
    const told = cellsOf('What happened').map((cells) => cells.slice(1).join(' | '));
    expect(told).toHaveLength(SAMPLE_RECORD.history.length + 1);
    for (const line of [
      'Spec approval: Spec changes requested | by a person · now Spec, active · after 0 s',
      'Builder ran | claude-sonnet-5-5 · failed: no progress · 40 turns · 10 min · $3.00 · 81 tool calls · 3B tokens · 812 MB of memory',
      'Checks ran | failed · 45 s',
      'Document of the refuter | not complete, sent back',
      'Findings: tests | 1 blocker · 2 majors · 1 minor · 3 rejected by another agent',
    ]) {
      expect(told).toContain(line);
    }
    expect(screen.getByRole('link', { name: '#53' }).getAttribute('href')).toBe(
      'https://github.com/acme/shop/pull/53',
    );
  });

  test('a number without a hit leads to the jobs it knows of', async () => {
    openAt('#/evaluation');
    const table = await screen.findByRole('table', { name: 'Signs' });
    const [none] = within(table).getAllByRole('link', { name: '0 of 4 (0%)' });
    if (none === undefined) throw new Error('the sample has a sign nobody showed');
    expect(goes(none)).toContain('hit=false');
  });

  test('more jobs than fit are on further pages', async () => {
    const next = SAMPLE_RECORD.job.id;
    hub.jobsAnswer = { ...SAMPLE_JOBS, next };
    openAt('#/jobs?report=evaluation&measure=stopped&hit=true');
    goes(await screen.findByRole('link', { name: 'Older jobs' }));
    await waitFor(() => {
      expect(asked()).toBe(`evaluation/jobs measure=stopped hit=true after=${next}`);
    });
    expect(goes(screen.getByRole('link', { name: 'To the newest' }))).not.toContain('after');
  });

  test('the keyboard goes along, also when a link is gone with its page', async () => {
    openAt('#/evaluation?agent=builder');
    const table = await screen.findByRole('table', { name: 'How the jobs went' });
    const link = within(table).getByRole('link', { name: '1 of 3 (33%)' });
    link.focus();
    goes(link);
    await screen.findByRole('table', { name: 'Jobs' });
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  test('a list without its number asks the hub nothing', async () => {
    openAt('#/jobs?report=system&sign=weather');
    await text('This address names no number.');
    expect(hub.asked.some((question) => question.startsWith('system/jobs'))).toBe(false);
    cleanup();
    openAt('#/jobs?report=evaluation&measure=stopped');
    await screen.findByRole('table', { name: 'Jobs' });
    expect(asked()).toBe('evaluation/jobs measure=stopped hit=true');
  });

  test('a job that is not there is not a hub that fails', async () => {
    openAt('#/job?id=00000000-0000-4000-8000-000000000000');
    expect((await screen.findByRole('alert')).textContent).toBe('There is no such job.');
    cleanup();
    openAt('#/job?id=../token');
    await text('This address names no job.');
  });
});

describe('system', () => {
  test('counts what went wrong, and leads to the jobs', async () => {
    openAt('#/system?days=7&repository=acme/shop');
    const table = await screen.findByRole('table', { name: 'What went wrong around the agents' });
    const signs = cellsOf('What went wrong around the agents').map((cells) => cells.slice(0, 3));
    expect(signs).toContainEqual(['Docker', '2', '2']);
    expect(signs).toContainEqual(['Out of turns', '1 of 11', '1']);
    expect(signs).toContainEqual(['Install failed', '0 of 4', '0']);
    expect(cellsOf('Open jobs now').slice(1)).toHaveLength(2);
    expect((await text('31 s')).closest('.stat')?.textContent).toContain('Median install');
    const row = within(table).getByRole('rowheader', { name: 'Docker' }).closest('tr');
    if (row === null) throw new Error('a header stands in a row');
    expect(goes(within(row).getByRole('link'))).toBe(
      '#/jobs?days=7&report=system&repository=acme%2Fshop&sign=docker',
    );
    await screen.findByRole('heading', { name: 'Docker' });
    expect(asked()).toBe('system/jobs repository=acme/shop sign=docker');
  });

  test('what no run told is not counted, and an idle factory says so', async () => {
    hub.systemAnswer = NO_SYSTEM;
    openAt('#/system');
    await text('No job is open now.');
    await text('No job moved on in this period.');
    expect(cellsOf('What went wrong around the agents')).toContainEqual([
      'Out of memory',
      'Not counted',
      'Not counted',
      expect.any(String),
    ]);
  });
});
