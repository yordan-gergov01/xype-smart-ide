// The person's Claude sign-in in words. It belongs to the Claude Code on this computer; the
// factory asks that program for it and never sees a password or a token (ADR-0041).

import { SUBSCRIPTION, type ClaudeAuth } from 'factory-spine';

export type ClaudeState =
  'checking' | 'missing' | 'signed-out' | 'signed-in' | 'other-sign-in' | 'unknown';

export interface AccountText {
  /** Two or three words beside the name Claude. */
  readonly short: string;
  readonly detail: string;
  /** What a click does next. */
  readonly action: string;
}

const TEXTS: Readonly<Record<ClaudeState, AccountText>> = {
  checking: {
    short: 'Checking…',
    detail: 'Asking Claude Code on this computer whether you are signed in.',
    action: 'Check again',
  },
  missing: {
    short: 'Claude Code was not found',
    detail:
      'The factory works with your own Claude Code, which was not found on this computer. Install it, then come back here.',
    action: 'Install',
  },
  'signed-out': {
    short: 'Not signed in',
    detail: 'Sign in with your Claude account. It opens in your browser, on Anthropic’s own page.',
    action: 'Sign in',
  },
  'signed-in': {
    short: 'Signed in with your Claude plan',
    detail:
      'The factory uses the sign-in of Claude Code on this computer, so you may have signed in ' +
      'there before. XYPE IDE never sees your password.',
    action: 'Claude account',
  },
  'other-sign-in': {
    short: 'Signed in without a Claude plan',
    detail:
      'Claude Code on this computer uses an API key or another service. The factory works only ' +
      'with a Claude plan; sign in with your Claude account.',
    action: 'Sign in',
  },
  unknown: {
    short: 'The sign-in could not be checked',
    detail: 'Claude Code on this computer did not answer. Check again, or sign in.',
    action: 'Check again',
  },
};

export const accountText = (state: ClaudeState): AccountText => TEXTS[state];

/** What Claude Code says now; `auth` is undefined when it was not found. */
export async function claudeState(
  auth: ClaudeAuth | undefined,
  signal: AbortSignal,
): Promise<ClaudeState> {
  if (auth === undefined) return 'missing';
  try {
    const { loggedIn, method } = await auth.status(signal);
    if (!loggedIn) return 'signed-out';
    return method === SUBSCRIPTION ? 'signed-in' : 'other-sign-in';
  } catch {
    return 'unknown';
  }
}
