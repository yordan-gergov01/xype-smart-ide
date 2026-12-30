import { readFile } from 'node:fs/promises';

import { GATE } from 'xype-config';

import type { Box, BoxEnding, Boxes } from '#spine/box/box.ts';
import { BoxError, GateAbortedError } from '#spine/errors.ts';
import { unixText } from '#spine/job-base.ts';
import { checkGateRun, type GateResult, type GateRun, type GateRunner } from '#spine/gate.ts';
import { factsOf } from '#spine/run-facts.ts';

/** The real gate: the project's checks in a new box that holds only the commit. */
export class BoxGate implements GateRunner {
  readonly #boxes: Boxes;

  constructor(boxes: Boxes) {
    this.#boxes = boxes;
  }

  async run(gate: GateRun, signal: AbortSignal): Promise<GateResult> {
    await checkGateRun(gate);
    const text = unixText(await readFile(gate.checksFile, 'utf8'));
    const { order, timeoutMs, band } = gate;
    const box = await this.#open(gate, signal);
    try {
      // A build can break the install; its log then goes back to the builder.
      if (box.installed.exitCode !== 0) return failed(box.installed);
      const env = { XYPE_BASE_SHA: order.base, XYPE_RULE_BAND: band };
      const ending = await box.script({ text, env, timeoutMs }, signal);
      if (ending.aborted) throw new GateAbortedError('the gate was stopped');
      return resultOf(ending);
    } finally {
      gate.onBox?.(await factsOf(box));
      await box.close();
    }
  }

  /** A stop while the box is made ends the gate like any other stop. */
  async #open({ order, report }: GateRun, signal: AbortSignal): Promise<Box> {
    const stopped = (): GateAbortedError => new GateAbortedError('the gate was stopped');
    if (isStopped(signal)) throw stopped();
    try {
      return await this.#boxes.open(order, report, signal);
    } catch (error) {
      if (error instanceof BoxError && isStopped(signal)) throw stopped();
      throw error;
    }
  }
}

/** Asked anew: the signal can change while something is awaited. */
const isStopped = ({ aborted }: AbortSignal): boolean => aborted;

function resultOf({ exitCode, timedOut, durationMs, log }: BoxEnding): GateResult {
  const passed = exitCode === 0 && !timedOut;
  return { passed, exitCode, timedOut, durationMs, log: log.slice(-GATE.maxLog) };
}

function failed(installed: BoxEnding): GateResult {
  const log = `install.sh failed, so nothing was checked.\n${installed.log}`;
  return resultOf({ ...installed, log });
}
