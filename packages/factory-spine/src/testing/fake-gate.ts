import { setTimeout as sleep } from 'node:timers/promises';

import { GATE } from 'xype-config';

import { GateAbortedError } from '#spine/errors.ts';
import { checkGateRun, type GateResult, type GateRun, type GateRunner } from '#spine/gate.ts';

/** What a scripted gate does: the same behaviours the contract's real scripts have. */
export type GateScript = 'pass' | 'fail' | 'slow' | 'noisy';
/** The same, and checks that fail each in its own way. */
export type FakeScript = GateScript | 'fail-2' | 'fail-3' | 'fail-4';

const LOGS: Readonly<Record<FakeScript, string>> = {
  pass: 'all good\n',
  fail: 'MARK-FAIL\n',
  'fail-2': 'MARK-FAIL two\n',
  'fail-3': 'MARK-FAIL three\n',
  'fail-4': 'MARK-FAIL four\n',
  slow: '',
  noisy: `${'x'.repeat(GATE.maxLog)}TAIL-END\n`,
};

/**
 * A gate that returns a scripted result in-process. Spine tests use it; it passes the
 * same gate contract as the shell adapter. `runs` keeps every gate it was asked to run.
 */
export class FakeGate implements GateRunner {
  readonly runs: GateRun[] = [];
  readonly #scriptFor: (gate: GateRun) => FakeScript;

  constructor(script: FakeScript | ((gate: GateRun) => FakeScript)) {
    this.#scriptFor = typeof script === 'string' ? () => script : script;
  }

  async run(gate: GateRun, signal: AbortSignal): Promise<GateResult> {
    await checkGateRun(gate);
    if (signal.aborted) throw new GateAbortedError('the gate was stopped before it began');
    this.runs.push(gate);
    gate.onBox?.({ installMs: 1, installed: true });
    const script = this.#scriptFor(gate);
    const log = LOGS[script].slice(-GATE.maxLog);
    if (script !== 'slow') {
      const exitCode = script.startsWith('fail') ? 3 : 0;
      return { passed: exitCode === 0, exitCode, timedOut: false, durationMs: 1, log };
    }
    try {
      await sleep(gate.timeoutMs, undefined, { signal });
    } catch {
      throw new GateAbortedError('the gate was stopped');
    }
    return { passed: false, exitCode: null, timedOut: true, durationMs: gate.timeoutMs, log };
  }
}
