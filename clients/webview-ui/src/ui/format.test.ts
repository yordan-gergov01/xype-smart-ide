import { expect, test } from 'vitest';

import { niceMax } from './day-chart.tsx';
import { counted, daysOf, duration, lastDays, money } from './format.ts';

test.each([
  [0, '0 s'],
  [59.4, '59 s'],
  [59.6, '1 min'],
  [3599, '1 h'],
  [6000, '1 h 40 min'],
  [86_399, '1 d'],
  [273_600, '3 d 4 h'],
])('%d seconds read as %s', (seconds, text) => {
  expect(duration(seconds)).toBe(text);
});

test('a cost too small for a cent is not shown as free', () => {
  expect([money(0), money(0.004), money(0.01), money(1234.5)]).toEqual([
    '$0.00',
    '<$0.01',
    '$0.01',
    '$1,234.50',
  ]);
});

test('counts agree with their word', () => {
  expect([counted(1, 'run'), counted(2000, 'run')]).toEqual(['1 run', '2,000 runs']);
});

test('a period is whole UTC days, today included', () => {
  const period = lastDays(7, new Date('2026-03-01T00:30:00+02:00'));
  expect(period).toEqual({ first: '2026-02-22', last: '2026-02-28' });
  expect(daysOf(period)).toHaveLength(7);
  expect(daysOf({ first: '2026-02-28', last: '2026-03-01' })).toEqual(['2026-02-28', '2026-03-01']);
});

test.each([
  [0, 1],
  [0.03, 0.05],
  [1, 1],
  [8.258, 10],
  [21, 50],
])('the scale for %d ends at %d', (value, end) => {
  expect(niceMax(value)).toBeCloseTo(end, 10);
});
