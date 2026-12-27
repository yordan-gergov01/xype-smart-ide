import { expect, test } from 'vitest';

import { claudeHtml } from './claude.ts';

const answer = { short: 'Not signed in', detail: 'Use your browser.', action: 'Sign in' };

test('the sign-in is said in words, with its next step as a button', () => {
  const html = claudeHtml(answer);
  expect(html).toContain('<strong>Not signed in</strong>');
  expect(html).toContain('<button data-ask="claude">Sign in</button>');
});

test('an answer of another shape shows nothing, and words are never markup', () => {
  for (const other of [undefined, null, 'x', {}, { ...answer, action: 1 }]) {
    expect(claudeHtml(other)).toBe('');
  }
  expect(claudeHtml({ ...answer, detail: '<img src=x>' })).not.toContain('<img');
});
