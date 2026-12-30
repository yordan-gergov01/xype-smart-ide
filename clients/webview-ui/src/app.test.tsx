// @vitest-environment jsdom
import { colors, type ThemeName } from '@xype/design-tokens';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { App } from './app.tsx';

import { InvalidAnswerError } from '@/hub/errors.ts';
import { MemoryHub } from '@/hub/testing/memory-hub.ts';
import {
  NO_CYCLE_TIME,
  NO_EVALUATION,
  SAMPLE_BOARD,
  SAMPLE_CREDENTIALS,
} from '@/hub/testing/samples.ts';

let hub: MemoryHub;
let setTheme: (theme: ThemeName) => void;

beforeEach(() => {
  hub = new MemoryHub();
  window.location.hash = '';
});
afterEach(cleanup);

function open(): void {
  const watchTheme = (apply: (theme: ThemeName) => void) => {
    setTheme = apply;
    apply('dark');
    return () => undefined;
  };
  render(
    <StrictMode>
      <App host={{ hub, watchTheme, sessionNote: 'Until you sign out.' }} />
    </StrictMode>,
  );
}

async function openAt(hash: string): Promise<void> {
  await hub.signIn(SAMPLE_CREDENTIALS);
  window.location.hash = hash;
  open();
}

function signIn(clientSecret: string): void {
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type('Client ID', ` ${SAMPLE_CREDENTIALS.clientId} `);
  type('Client secret', clientSecret);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

const text = (name: string | RegExp) => screen.findByText(name);

describe('the session', () => {
  test('wrong credentials are refused and the secret is cleared', async () => {
    open();
    signIn('wrong');
    expect((await screen.findByRole('alert')).textContent).toMatch(/not right/);
    const secret = screen.getByLabelText<HTMLInputElement>('Client secret');
    expect([secret.value, secret.type]).toEqual(['', 'password']);
    expect(document.activeElement).toBe(secret);
  });

  test('a hub that is down is not called a wrong secret', async () => {
    hub.setDown(true);
    open();
    signIn(SAMPLE_CREDENTIALS.clientSecret);
    expect((await screen.findByRole('alert')).textContent).toBe('The hub cannot be reached.');
  });

  test('signing in opens the board; signing out closes it without a complaint', async () => {
    open();
    signIn(SAMPLE_CREDENTIALS.clientSecret);
    await screen.findByRole('heading', { name: 'Board' });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', { name: 'Sign in to the hub' });
    expect(screen.queryByText(/session ended/)).toBeNull();
  });

  test('a session the hub ends asks to sign in again', async () => {
    open();
    signIn(SAMPLE_CREDENTIALS.clientSecret);
    await text('Live');
    hub.revoke();
    act(() => {
      hub.emit('job.created');
    });
    await waitFor(() => screen.getByText(/session ended/), { timeout: 3000 });
  });

  test('nothing is kept in the browser', async () => {
    open();
    signIn(SAMPLE_CREDENTIALS.clientSecret);
    await screen.findByRole('heading', { name: 'Board' });
    expect([localStorage.length, sessionStorage.length, document.cookie]).toEqual([0, 0, '']);
  });
});

describe('the board', () => {
  test('shows each job in its stage with links to GitHub', async () => {
    await openAt('#/board');
    const merge = await screen.findByRole('region', { name: /^Merge/ });
    const card = within(merge).getByRole('article');
    expect(card.textContent).toMatch(/Waiting for a person.*High risk.*Estimated cost \$3\.75/);
    const links = within(card).getAllByRole<HTMLAnchorElement>('link');
    expect(links.map(({ href, rel, target }) => [href, rel, target])).toEqual([
      ['https://github.com/acme/shop/issues/3', 'noopener noreferrer', '_blank'],
      ['https://github.com/acme/shop/pull/52', 'noopener noreferrer', '_blank'],
    ]);
  });

  test('follows the hub', async () => {
    await openAt('#/board');
    await screen.findByRole('region', { name: /^Merge/ });
    hub.boardAnswer = { columns: SAMPLE_BOARD.columns.map((c) => ({ ...c, total: 0, jobs: [] })) };
    act(() => {
      hub.emit('job.transition');
    });
    await waitFor(() => screen.getByText(/No open jobs/), { timeout: 3000 });
  });

  test('says when it shows only the newest jobs', async () => {
    const columns = SAMPLE_BOARD.columns.map((c) =>
      c.stage === 'merge' ? { ...c, total: 63 } : c,
    );
    hub.boardAnswer = { columns };
    await openAt('#/board');
    await text('The newest 1 of 63');
  });

  test('a failed read says so and can be tried again', async () => {
    await hub.signIn(SAMPLE_CREDENTIALS);
    hub.setDown(true);
    open();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The hub cannot be reached.');
    await text('Reconnecting…');
    hub.setDown(false);
    const again = screen.getByRole('button', { name: 'Try again' });
    again.focus();
    fireEvent.click(again);
    await screen.findByRole('region', { name: /^Merge/ });
    expect(document.activeElement?.tagName).toBe('MAIN');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('an answer it does not understand has its own message', async () => {
    hub.board = () => Promise.reject(new InvalidAnswerError('stage'));
    await openAt('#/board');
    await text(/not understood/);
  });
});

describe('spending', () => {
  test('every amount is called an estimate', async () => {
    await openAt('#/spending');
    await screen.findByRole('heading', { name: 'Spending (estimated cost)' });
    expect((await text('$19.01')).closest('.stat')?.textContent).toBe('Estimated cost$19.01');
    await text(/not a bill/);
    const models = screen.getByRole('table', { name: 'Estimated cost by model' });
    const names = within(models).getAllByRole('rowheader');
    expect(names[0]?.textContent).toBe('claude-opus-5-5');
    screen.getByRole('table', { name: 'Estimated cost by stage' });
  });

  test('the days can be read with the keyboard, days without runs included', async () => {
    await openAt('#/spending');
    const chart = await screen.findByRole('slider', { name: 'Estimated cost by day' });
    const value = () => chart.getAttribute('aria-valuetext');
    expect(chart.getAttribute('aria-valuemax')).toBe('14');
    expect(value()).toBe('20 Dec: estimated cost $8.26, 9 runs');
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(value()).toBe('19 Dec: estimated cost $3.25, 3 runs');
    fireEvent.keyDown(chart, { key: 'Home' });
    expect(value()).toBe('7 Dec: estimated cost $0.00, 0 runs');
  });

  test('another period is another question, kept across views', async () => {
    await openAt('#/spending');
    fireEvent.change(await screen.findByLabelText('Period'), { target: { value: '7' } });
    await waitFor(() => {
      const [, first = '', last = ''] = hub.asked.at(-1)?.split(' ') ?? [];
      expect(Date.parse(last) - Date.parse(first)).toBe(6 * 86_400_000);
    });
    act(() => {
      window.location.hash = '#/cycle-time';
    });
    await screen.findByRole('heading', { name: 'Cycle time' });
    expect(screen.getByLabelText<HTMLSelectElement>('Period').value).toBe('7');
  });

  test('a period without runs says so', async () => {
    hub.spendingAnswer = {
      ...hub.spendingAnswer,
      total: { runs: 0, estimatedCostUsd: 0 },
      byModel: [],
      byStage: [],
      byDay: [],
    };
    await openAt('#/spending');
    await text('No agent ran in this period.');
  });
});

describe('cycle time', () => {
  test('shows the medians, and work apart from waiting', async () => {
    await openAt('#/cycle-time');
    expect((await text('1 h 40 min')).closest('.stat')?.textContent).toContain('Median cycle time');
    const rows = within(screen.getByRole('table', { name: 'Time per stage' })).getAllByRole('row');
    const cells = rows.map((row) => [...row.children].map((cell) => cell.textContent));
    expect(cells).toContainEqual(['Spec approval', 'None', '20 min (90% within 20 min)', '2']);
    expect(cells).toContainEqual(['Build', '15 min (90% within 15 min)', 'None', '2']);
  });

  test('a period without merges says so', async () => {
    hub.cycleTimeAnswer = NO_CYCLE_TIME;
    await openAt('#/cycle-time');
    await text('No job was merged in this period.');
  });
});

describe('evaluation', () => {
  const cellsOf = (name: string) =>
    within(screen.getByRole('table', { name }))
      .getAllByRole('row')
      .map((row) => [...row.children].map((cell) => cell.textContent));

  test('says of how many each number is, and nothing where nobody counted', async () => {
    await openAt('#/evaluation');
    await screen.findByRole('table', { name: 'Agents' });
    const jobs = cellsOf('How the jobs went').map(([name, value]) => [name, value]);
    expect(jobs).toContainEqual(['Checks passed the first time', '2 of 4 (50%)']);
    expect(jobs).toContainEqual(['Review passed the first time', '3 of 4 (75%)']);
    expect(jobs).toContainEqual(['Not proven after the merge', '1 of 3 (33%)']);
    expect(cellsOf('Agents')).toContainEqual([
      ...['Builder', '5', '1', '0', '1 of 4', 'Not counted', '12', '2 min', '$10.00'],
    ]);
    expect(cellsOf('Agents')).toContainEqual([
      ...['Refuter', '1', '0', '0', 'Not counted', '1 of 2', '12', '2 min', '$0.50'],
    ]);
    expect(cellsOf('Runs of the checks')).toContainEqual(['Failed', '1 of 8 (13%)']);
    await text('3 of 4 jobs with a known cost');
  });

  test('keeps the judgement of agents apart, and says what is not measured', async () => {
    await openAt('#/evaluation');
    await screen.findByRole('heading', { name: 'Judged by agents' });
    expect(cellsOf('Reviews')).toContainEqual([
      'Tests',
      '1 of 1',
      '1 of 1',
      '1',
      '2',
      '1',
      '3 of 3',
    ]);
    expect(cellsOf('Reviews')).toContainEqual([
      'Code',
      '1 of 4',
      '3 of 4',
      '0',
      '1',
      '4',
      '0 of 1',
    ]);
    await text(/Test coverage/);
  });

  test('a review whose findings nobody reported is not one without findings', async () => {
    const [code] = hub.evaluationAnswer.lenses;
    if (code === undefined) throw new Error('the sample has a lens');
    hub.evaluationAnswer = {
      ...hub.evaluationAnswer,
      rejectedCostUsd: null,
      lenses: [{ ...code, findings: null }],
    };
    await openAt('#/evaluation');
    await screen.findByRole('table', { name: 'Reviews' });
    // Nor is a cost nobody reported a cost of nothing.
    expect(screen.getByText('Refused or cancelled').closest('.stat')?.textContent).toBe(
      'Refused or cancelled1',
    );
    expect(cellsOf('Reviews')[1]).toEqual([
      'Code',
      '1 of 4',
      ...Array<string>(5).fill('Not counted'),
    ]);
  });

  test('a period in which no job ended says so', async () => {
    hub.evaluationAnswer = NO_EVALUATION;
    await openAt('#/evaluation');
    await text('No job ended in this period.');
  });
});

test("the page wears the tokens of the host's theme", async () => {
  await openAt('#/board');
  await screen.findByRole('region', { name: /^Merge/ });
  const background = () => document.documentElement.style.getPropertyValue('--xype-background');
  expect(background()).toBe(colors.dark.background);
  act(() => {
    setTheme('light');
  });
  expect(background()).toBe(colors.light.background);
});

test('the current view is marked, and an unknown address opens the board', async () => {
  await openAt('#/inbox');
  const nav = screen.getByRole('navigation', { name: 'Views' });
  const current = within(nav)
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page');
  expect(current.map((link) => link.textContent)).toEqual(['Board']);
  await waitFor(() => {
    expect(document.title).toBe('Board · XYPE Factory');
  });
});
