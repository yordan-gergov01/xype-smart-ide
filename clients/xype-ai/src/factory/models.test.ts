import { describe, expect, it } from 'vitest';

import type { ModelSetting } from 'factory-spine';

import { modelLabel, modelOffers, modelProblem, modelsSummary } from './models.ts';

const setting = (model: string): ModelSetting => ({
  step: 'build',
  model,
  byDefault: 'claude-opus-5-6',
  chosen: true,
  maxBudgetUsd: 10,
});

it.each([
  ['claude-opus-5-6', 'Opus 5.6'],
  ['claude-sonnet-6', 'Sonnet 6'],
  ['claude-opus-5-6[1m]', 'Opus 5.6, long context'],
  ['claude-opus-5-6-20261101', 'claude-opus-5-6-20261101'],
  ['opus', 'opus'],
])('calls %s %s', (model, label) => {
  expect(modelLabel(model)).toBe(label);
});

describe('the offers', () => {
  const models = [
    { name: 'claude-opus-5-6', about: 'For complex work' },
    { name: 'claude-sonnet-5-6', about: 'For everyday tasks' },
  ];
  const own = { model: undefined, label: 'The project’s model', note: 'Opus 5.6', about: '' };

  it('are what Claude Code lists, in its words', () => {
    const offers = modelOffers(undefined, models);
    expect(offers.map(({ label }) => label)).toEqual([
      'The project’s model',
      'Opus 5.6',
      'Sonnet 5.6',
    ]);
    expect(offers[2]?.about).toBe('For everyday tasks');
    expect(modelOffers(undefined, [])).toHaveLength(1);
  });

  it('begin with the one in use, so that Enter alone changes nothing', () => {
    const chosen = modelOffers(setting('claude-sonnet-5-6'), models);
    expect(chosen.map(({ label }) => label)).toEqual([
      'Sonnet 5.6',
      'Opus 5.6',
      'The project’s model',
    ]);
    expect(chosen[0]).toMatchObject({ note: 'claude-sonnet-5-6, in use' });
    expect(modelOffers({ ...setting('claude-opus-5-6'), chosen: false }, models)[0]).toEqual(own);
  });

  it('keep one in use that the list does not have', () => {
    const offers = modelOffers(setting('claude-next-7'), models);
    expect(offers[0]).toMatchObject({ model: 'claude-next-7', label: 'Next 7' });
    expect(offers.at(-1)).toEqual(own);
  });
});

it('names each model once in the closed row', () => {
  const all = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-6'].map(setting);
  expect(modelsSummary(all)).toBe('Opus 5.6, Sonnet 5.6');
});

it('accepts a name written by hand, and says why another one does not fit', () => {
  expect(modelProblem(' claude-opus-6 ')).toBeUndefined();
  for (const text of ['', '--model', 'two words', 'Opus 5.6']) {
    expect(modelProblem(text)).toContain('claude-opus-5-6');
  }
});
