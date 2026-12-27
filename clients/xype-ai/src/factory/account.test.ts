import { expect, it } from 'vitest';

import type { AuthStatus } from 'factory-spine';

import { accountText, claudeState } from './account.ts';

const signal = new AbortController().signal;
const says = (status: AuthStatus) => ({ status: () => Promise.resolve(status) });

it.each([
  [undefined, 'missing', 'Install'],
  [says({ loggedIn: false, method: 'none' }), 'signed-out', 'Sign in'],
  [says({ loggedIn: true, method: 'claude.ai' }), 'signed-in', 'Claude account'],
  [says({ loggedIn: true, method: 'api_key' }), 'other-sign-in', 'Sign in'],
  [{ status: () => Promise.reject(new Error('broken')) }, 'unknown', 'Check again'],
])('knows where the person stands and what to do next (%#)', async (auth, state, action) => {
  const found = await claudeState(auth, signal);
  expect(found).toBe(state);
  expect(accountText(found).action).toBe(action);
});

it('says whose sign-in it is', () => {
  expect(accountText('signed-in').detail).toContain('Claude Code on this computer');
});
