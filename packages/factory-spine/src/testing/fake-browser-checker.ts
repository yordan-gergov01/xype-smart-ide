import { setTimeout as sleep } from 'node:timers/promises';

import type {
  BrowserChecker,
  BrowserExplorer,
  BrowserResult,
  BrowserRun,
  BrowserVisit,
  CheckRun,
  PageView,
  Problem,
} from '#spine/browser-checker.ts';
import { RunnerAbortedError } from '#spine/errors.ts';
import { checkedOrigin } from '#spine/factory-config.ts';

/** What a scripted check does: it passes, or it ends with a problem. */
export type CheckScript = 'pass' | Problem;

export const SAMPLE_VIEW: PageView = {
  path: '/projects',
  title: 'Sample',
  outline: '- heading "Projects" [level=1]\n- textbox "Name"',
  scriptErrors: 0,
  serverErrors: 0,
};

/**
 * A checker that returns a scripted result in-process. Spine tests use it; it passes the
 * same contract as the Playwright adapter. `runs` keeps every check it was asked to run.
 */
export class FakeBrowserChecker implements BrowserChecker, BrowserExplorer {
  readonly runs: CheckRun[] = [];
  /** What every visited page shows. */
  view: PageView = SAMPLE_VIEW;
  readonly #scriptFor: (check: CheckRun) => CheckScript;

  constructor(script: CheckScript | ((check: CheckRun) => CheckScript) = 'pass') {
    this.#scriptFor = typeof script === 'string' ? () => script : script;
  }

  async visit(check: BrowserRun, signal: AbortSignal): Promise<BrowserVisit> {
    const result = await this.run(check, signal);
    const shown = result.outcome !== 'not-checked' && result.problem !== 'away';
    return { result, view: shown && result.problem !== 'timeout' ? this.view : undefined };
  }

  async run(check: CheckRun, signal: AbortSignal): Promise<BrowserResult> {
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
    const step = script === 'browser' || script === 'sign-in' ? null : check.steps.length;
    return { outcome, step, problem: script, ...base };
  }
}
