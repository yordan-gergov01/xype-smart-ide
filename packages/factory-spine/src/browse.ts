import { BROWSER } from 'xype-config';

import type { Activity } from '#spine/activity.ts';
import type { BrowserChecker, SignIn } from '#spine/browser-checker.ts';
import { ConfigInvalidError } from '#spine/errors.ts';
import type { JobBase } from '#spine/job-base.ts';
import type { StageContext } from '#spine/step-context.ts';
import { signInFor, type TestAccountStore } from '#spine/test-account.ts';
import type { Worktrees } from '#spine/worktrees.ts';

interface Browsing {
  readonly browser: BrowserChecker;
  readonly accounts: TestAccountStore;
  readonly trees: Worktrees;
  readonly activity?: Activity;
}

/** The browser of one step. The account is read once, when a check needs it, and goes with it. */
export function browseWith(
  { browser, accounts, trees, activity }: Browsing,
  { base, signal }: { readonly base: JobBase; readonly signal: AbortSignal },
): StageContext['browse'] {
  let account: Promise<SignIn> | undefined;
  const { key: project } = trees;
  return async (steps, { address: origin, signedIn }) => {
    activity?.note('now', 'the browser checks the change');
    const { verify } = base.config;
    const run = { origin, steps, passwordLabel: verify?.signIn?.password };
    if (!signedIn) return browser.run({ ...run, timeoutMs: BROWSER.checkMs }, signal);
    if (verify === undefined) throw new ConfigInvalidError('it has no block "verify"');
    account ??= signInFor(accounts, project, verify);
    const signIn = await account;
    return browser.run({ ...run, timeoutMs: BROWSER.checkMs + BROWSER.signInMs, signIn }, signal);
  };
}
