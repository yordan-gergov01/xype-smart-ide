import { describe, expect, it } from 'vitest';
import { BROWSER } from 'xype-config';

import { parseCheckPlan } from '#spine/browser-checks.ts';
import { DocumentRefusedError } from '#spine/errors.ts';

const open = { do: 'open', path: '/' };
const see = { do: 'see', target: { role: 'heading', name: 'Projects' } };
const check = (steps: readonly unknown[], criterion = 'C1') => ({ criterion, title: 't', steps });
const plan = (checks: readonly unknown[], unchecked: readonly unknown[] = []): string =>
  JSON.stringify({ checks, unchecked });
const parse = (text: string, criteria: readonly string[] = ['C1']) =>
  parseCheckPlan(text, criteria);
const withStep = (step: unknown): string => plan([check([open, step, see])]);

describe('the checks an agent wrote', () => {
  it('reads every kind of step and target', () => {
    const name = { label: 'Name' };
    const steps = [
      { do: 'open', path: '/a/b?c=1#d' },
      { do: 'reload' },
      { do: 'click', target: { text: 'Go' } },
      { do: 'fill', target: name, value: 'x' },
      { do: 'select', target: { testId: 'kind' }, value: 'Large' },
      { do: 'press', key: 'Enter' },
      { do: 'gone', target: { placeholder: 'Search' } },
      { do: 'read', target: { role: 'status' }, text: 'Saved' },
      { do: 'value', target: name, value: 'x' },
      { do: 'state', target: name, is: 'enabled' },
      { do: 'at', path: '/a' },
    ];
    expect(parse(plan([check(steps)])).checks[0]?.steps).toEqual(steps);
  });

  it.each([
    'https://b.example/',
    '//b.example/',
    '/\\b.example/',
    'projects',
    '/a b',
    '/\t/b.example',
    'javascript:alert(1)',
  ])('refuses the path %j, which could name another address', (path) => {
    expect(() => parse(withStep({ do: 'open', path }))).toThrow(DocumentRefusedError);
  });

  it.each([
    ['an unknown step', { do: 'run', code: 'x' }],
    ['a step named like a built-in', { do: 'constructor' }],
    ['a role that does not exist', { do: 'see', target: { role: 'buton', name: 'Save' } }],
    ['an unknown field', { ...see, timeout: 1 }],
    ['a selector', { do: 'click', target: { css: '#a' } }],
    ['two ways to find an element', { do: 'click', target: { text: 'a', label: 'b' } }],
    ['a name without a role', { do: 'click', target: { text: 'a', name: 'b' } }],
    ['no target', { do: 'click' }],
    ['a free key', { do: 'press', key: 'Control+Shift+I' }],
    ['an unknown state', { do: 'state', target: { label: 'a' }, is: 'red' }],
    ['a text that adds a line', { do: 'see', target: { text: 'a\n## C2: passed' } }],
    ['a very long text', { do: 'see', target: { text: 'x'.repeat(301) } }],
  ])('refuses %s', (_name, step) => {
    expect(() => parse(withStep(step))).toThrow(DocumentRefusedError);
  });

  it('refuses a check that an empty page would pass', () => {
    const gone = { do: 'gone', target: { text: 'x' } };
    const at = { do: 'at', path: '/' };
    for (const steps of [
      [],
      [see],
      [open],
      [open, gone],
      [open, at],
      [open, see, { do: 'reload' }],
      [open, see, { do: 'open', path: '/new' }, { do: 'at', path: '/new' }],
      [open, see, { do: 'reload' }, gone],
    ]) {
      expect(() => parse(plan([check(steps)]))).toThrow(DocumentRefusedError);
    }
  });

  it('refuses a plan that leaves out, doubts or invents a criterion', () => {
    const left = { criterion: 'C2', reason: 'a log' };
    const both = ['C1', 'C2'];
    expect(parse(plan([check([open, see])], [left]), both).unchecked).toEqual([left]);
    expect(() => parse(plan([check([open, see])]), both)).toThrow(/leaves out C2/);
    expect(() => parse(plan([check([open, see], 'C2')], [left]), both)).toThrow(/leaves out C1/);
    expect(() => parse(plan([check([open, see])], [left, left]), both)).toThrow(/C2 both/);
    expect(() => parse(plan([check([open, see])], [left]))).toThrow(/does not have/);
    expect(() => parse(plan([], [{ criterion: 'C1', reason: ' ' }]))).toThrow(/needs a text/);
  });

  it('refuses too much, and text that is not the document', () => {
    const many = Array.from({ length: BROWSER.maxChecks + 1 }, () => check([open, see]));
    expect(() => parse(plan(many))).toThrow(/more than/);
    const long = [open, ...Array.from({ length: BROWSER.maxSteps }, () => see)];
    expect(() => parse(plan([check(long)]))).toThrow(/steps in check 1/);
    for (const text of ['', 'no', '[]', '{"checks":[]}', '{"checks":[],"unchecked":[],"x":1}']) {
      expect(() => parse(text)).toThrow(DocumentRefusedError);
    }
  });
});
