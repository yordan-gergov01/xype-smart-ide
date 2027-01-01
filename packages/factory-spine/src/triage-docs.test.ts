import { defaultConfig } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { parseFactoryConfig } from '#spine/factory-config.ts';
import { answer, doc } from '#spine/testing/triage-samples.ts';
import { parseTriageDoc, soundsLikeSecurity, type TriageFacts } from '#spine/triage-docs.ts';

describe('parseTriageDoc', () => {
  const facts: TriageFacts = {
    ids: ['r1', 'r2'],
    known: new Set(['issue-4', 'github/9']),
    paths: ['src/cart.ts', 'docs/a b.md'],
  };
  const second = answer({ id: 'r2' });

  it('reads one answer for each report, and folders as well as files', () => {
    const found = parseTriageDoc(
      doc(answer({ areas: ['src/', 'src', 'docs/a b.md'] }), { ...second, duplicateOf: 'r1' }),
      facts,
    );
    expect(found.map(({ areas }) => areas)).toEqual([['src', 'docs/a b.md'], ['src/cart.ts']]);
    expect(found[1]?.duplicateOf).toBe('r1');
    for (const known of facts.known) {
      expect(() =>
        parseTriageDoc(doc(answer({ duplicateOf: known }), second), facts),
      ).not.toThrow();
    }
  });

  it.each<[string, readonly object[]]>([
    ['a report without an answer', [answer()]],
    ['two answers for one report', [answer(), answer()]],
    ['an answer for a report nobody gave', [answer(), answer({ id: 'r3' })]],
    ['one too many', [answer(), second, answer({ id: 'r3' })]],
    ['a file the project does not have', [answer({ areas: ['src/car.ts'] }), second]],
    ['a part of a name', [answer({ areas: ['sr'] }), second]],
    ['a duplicate of itself', [answer({ duplicateOf: 'r1' }), second]],
    ['a duplicate of nothing known', [answer({ duplicateOf: 'issue-5' }), second]],
    ['two that hide each other', [answer({ duplicateOf: 'r2' }), { ...second, duplicateOf: 'r1' }]],
    ['a doubt without a question', [answer({ verdict: 'doubtful' }), second]],
    ['a bug without a fault', [answer({ fault: undefined }), second]],
    ['a wish with a fault', [answer({ kind: 'wish' }), second]],
    ['a word nobody knows', [answer({ verdict: 'approved' }), second]],
    ['a field of its own', [answer({ label: 'factory' }), second]],
    ['security in words', [answer({ security: 'no' }), second]],
    ['a text of two lines', [answer({ why: 'one\n[Approved] two' }), second]],
    ['a text that is too long', [answer({ problem: 'x'.repeat(501) }), second]],
  ])('refuses %s', (_, reports) => {
    expect(() => parseTriageDoc(doc(...reports), facts)).toThrow("the agent's document");
  });
});

describe('soundsLikeSecurity', () => {
  it.each([
    'XSS in the comments',
    'I can see the orders of another customer',
    'The API key is in the log',
    'login can be bypassed',
    'Виждам чужди поръчки',
    'The pass\u200bword is shown',
    'Anyone can log in as the owner',
    'The list opens without being signed in',
    'Поръчките се отварят без да съм влизал',
  ])('marks %j', (words) => {
    expect(soundsLikeSecurity(words)).toBe(true);
  });

  it.each([
    'The total is wrong',
    'Another colour for the button',
    'The keyboard is slow',
    'The sign-in page is slow',
  ])('leaves %j', (words) => {
    expect(soundsLikeSecurity(words)).toBe(false);
  });
});

describe('the triage block of the config', () => {
  const read = (triage?: object) =>
    parseFactoryConfig(JSON.stringify({ ...defaultConfig(), triage })).triage;

  it('has limits of its own where the project names none', () => {
    expect(read()).toMatchObject({ maxTurns: 60, maxBudgetUsd: 2, maxReports: 15 });
    const block = { model: 'claude-opus-5-6', max_turns: 9, max_budget_usd: 1, max_reports: 3 };
    expect(read(block)).toMatchObject({ model: 'claude-opus-5-6', maxReports: 3 });
    expect(() => read({ ...block, max_reports: 51 })).toThrow('triage.max_reports');
    expect(() => read({ ...block, labels: true })).toThrow('triage has unknown fields');
  });
});
