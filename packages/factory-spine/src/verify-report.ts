import type { BrowserResult } from '#spine/browser-checker.ts';
import type { BrowserCheck, CheckPlan } from '#spine/browser-checks.ts';
import { printable } from '#spine/printable.ts';

/** What the checks of the deployed change showed, for the person. */
export const REPORT_FILE = 'verify.md';

/** What a person reads before closing merged work: the checks' report, or that there is none. */
export const proofText = (id: string, report: string): string =>
  report === '' ? `${id}: nothing was checked in a browser` : printable(report);

export interface CheckedStep {
  readonly check: BrowserCheck;
  readonly result: BrowserResult;
}

export type CriterionState = 'passed' | 'failed' | 'not checked';

/** Passed only when the criterion has a check and every one of its checks passed. */
export function criterionState(name: string, done: readonly CheckedStep[]): CriterionState {
  const own = done.filter(({ check }) => check.criterion === name);
  if (own.length === 0) return 'not checked';
  return own.every(({ result }) => result.outcome === 'passed') ? 'passed' : 'failed';
}

/** How a check ended, in the spine's own words. */
export function endingOf({ outcome, step, problem }: BrowserResult): string {
  if (outcome === 'passed') return 'passed';
  return `failed${step === null ? '' : ` at step ${String(step)}`}: ${problem ?? 'unknown'}`;
}

function checkText({ check, result }: CheckedStep): string {
  const steps = check.steps.map((step, i) => `${String(i + 1)}. ${JSON.stringify(step)}`);
  const blocked =
    result.blocked === 0
      ? ''
      : `\nRequests to other addresses, all refused: ${String(result.blocked)}\n`;
  const signedIn = check.signedIn === true ? '\nSigned in as the test account.\n' : '';
  return `### ${check.title}\n\nResult: ${endingOf(result)}\n${signedIn}${blocked}\n${steps.join('\n')}\n`;
}

/**
 * The report: each criterion with its checks, step by step, so the person can judge how much a
 * passed check proves. It names no page content; titles, steps and reasons are the agent's.
 */
export function reportText(
  criteria: readonly string[],
  plan: CheckPlan,
  done: readonly CheckedStep[],
): string {
  const states = criteria.map((name) => [name, criterionState(name, done)] as const);
  const proven = states.every(([, state]) => state === 'passed');
  const parts = states.map(([name, state]) => {
    const own = done.filter(({ check }) => check.criterion === name).map(checkText);
    const reason = plan.unchecked.find(({ criterion }) => criterion === name)?.reason;
    const why = reason === undefined ? [] : [`The verifier's reason: ${reason}\n`];
    return [`## ${name}: ${state}\n`, ...why, ...own].join('\n');
  });
  return (
    `RESULT: ${proven ? 'every criterion passed' : 'not every criterion is proven'}\n\n` +
    'A passed check shows that its steps held in a browser, no more. Read the steps.\n\n' +
    parts.join('\n')
  );
}
