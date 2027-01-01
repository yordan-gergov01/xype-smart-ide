import { describe, expect, it } from 'vitest';

import { isSignInProblem, ticketsIn } from './tickets.ts';

describe('the tickets a person picks from', () => {
  it('reads what the command prints', () => {
    const lines = ['ABC-12\tHigh\tGreet people', 'ABC-1\t-\tOld', 'No open ticket waits.'];
    expect(ticketsIn(lines)).toEqual([
      { ref: 'ABC-12', priority: 'High', title: 'Greet people' },
      { ref: 'ABC-1', priority: '', title: 'Old' },
    ]);
  });

  it.each([
    ['you are not signed in to https://acme.atlassian.net: connect Jira first', true],
    ['Jira refused the sign-in: the token may have expired; connect Jira again', true],
    ['Jira has no such project or ticket, or this account may not see it', true],
    ['Jira asks to wait; try again in a few minutes', false],
    ['Jira cannot be reached; check your internet connection', false],
  ])('%j', (why, settles) => {
    expect(isSignInProblem(why)).toBe(settles);
  });
});
