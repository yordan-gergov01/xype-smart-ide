import { setTimeout as sleep } from 'node:timers/promises';

import { GateAbortedError } from '#spine/errors.ts';
import {
  checkGateRun,
  MAX_GATE_LOG_CHARS,
  type GateResult,
  type GateRun,
  type GateRunner,
} from '#spine/gate.ts';

/** What a scripted gate does: the same behaviours the contract's real scripts have. */
export type GateScript = 'pass' | 'fail' | 'slow' | 'noisy';

const LOGS: Readonly<Record<GateScript, string>> = {
  pass: 'all good\n',
  fail: 'MARK-FAIL\n',
  slow: '',
  noisy: `${'x'.repeat(MAX_GATE_LOG_CHARS)}TAIL-END\n`,
};

/**
 * A gate that returns a scripted result in-process. Spine tests use it; it passes the
 * same gate contract as the shell adapter. `runs` keeps every gate it was asked to run.
 */
export class FakeGate implements GateRunner {
  readonly runs: GateRun[] = [];
  readonly #scriptFor: (gate: GateRun) => GateScript;

  constructor(script: GateScript | ((gate: GateRun) => GateScript)) {
    this.#scriptFor = typeof script === 'string' ? () => script : script;
  }

  async run(gate: GateRun, signal: AbortSignal): Promise<GateResult> {
    await checkGateRun(gate);
    if (signal.aborted) throw new GateAbortedError('the gate was stopped before it began');
    this.runs.push(gate);
    const script = this.#scriptFor(gate);
    const log = LOGS[script].slice(-MAX_GATE_LOG_CHARS);
    if (script !== 'slow') {
      const exitCode = script === 'fail' ? 3 : 0;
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
