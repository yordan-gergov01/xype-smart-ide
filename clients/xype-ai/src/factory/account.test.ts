import { expect, it } from 'vitest';

import type { AuthStatus } from 'factory-spine';

import { accountText, claudeSignIn } from './account.ts';

const signal = new AbortController().signal;
const says = (status: AuthStatus) => ({ status: () => Promise.resolve(status) });

it.each([
  [undefined, 'missing', 'Install'],
  [says({ loggedIn: false, method: 'none' }), 'signed-out', 'Sign in'],
  [says({ loggedIn: true, method: 'claude.ai' }), 'signed-in', 'Claude account'],
  [says({ loggedIn: true, method: 'api_key' }), 'other-sign-in', 'Sign in'],
  [{ status: () => Promise.reject(new Error('broken')) }, 'unknown', 'Check again'],
])('knows where the person stands and what to do next (%#)', async (auth, state, action) => {
  const found = await claudeSignIn(auth, signal);
  expect(found.state).toBe(state);
  expect(accountText(found).action).toBe(action);
});

it('names the account, so a person with several knows which one is used', async () => {
  const status = { loggedIn: true, method: 'claude.ai', account: 'me@example.invalid' };
  const mine = await claudeSignIn(says(status), signal);
  expect(accountText(mine).short).toBe('Signed in as me@example.invalid');
  expect(accountText({ state: 'signed-in' }).short).toBe('Signed in with your Claude plan');
});

it('says whose sign-in it is', () => {
  expect(accountText({ state: 'signed-in' }).detail).toContain('Claude Code on this computer');
});
