import { setTimeout as sleep } from 'node:timers/promises';

import type { BrowserChecker, BrowserResult, BrowserRun, Problem } from '#spine/browser-checker.ts';
import { RunnerAbortedError } from '#spine/errors.ts';
import { checkedOrigin } from '#spine/factory-config.ts';

/** What a scripted check does: it passes, or it ends with a problem. */
export type CheckScript = 'pass' | Problem;

/**
 * A checker that returns a scripted result in-process. Spine tests use it; it passes the
 * same contract as the Playwright adapter. `runs` keeps every check it was asked to run.
 */
export class FakeBrowserChecker implements BrowserChecker {
  readonly runs: BrowserRun[] = [];
  readonly #scriptFor: (check: BrowserRun) => CheckScript;

  constructor(script: CheckScript | ((check: BrowserRun) => CheckScript) = 'pass') {
    this.#scriptFor = typeof script === 'string' ? () => script : script;
  }

  async run(check: BrowserRun, signal: AbortSignal): Promise<BrowserResult> {
    checkedOrigin(check.origin);
    if (signal.aborted) throw new RunnerAbortedError('the browser check was stopped');
    this.runs.push(check);
    const script = this.#scriptFor(check);
    const base = { blocked: 0, durationMs: 1 };
    if (script === 'pass') return { outcome: 'passed', step: null, problem: null, ...base };
    if (script === 'timeout') {
      try {
        await sleep(check.timeoutMs, undefined, { signal });
      } catch {
        throw new RunnerAbortedError('the browser check was stopped');
      }
      return { outcome: 'failed', step: null, problem: 'timeout', ...base };
    }
    const outcome = script === 'unreachable' || script === 'browser' ? 'not-checked' : 'failed';
    const step = script === 'browser' ? null : check.steps.length;
    return { outcome, step, problem: script, ...base };
  }
}
