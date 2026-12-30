import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import { GATE } from 'xype-config';

import type { BoxOrder } from '#spine/box/box.ts';
import { GateRefusedError } from '#spine/errors.ts';
import { RISK_BANDS, type RiskBand } from '#spine/job.ts';
import type { OnBox } from '#spine/run-facts.ts';

/** One gate run: the project's checks on a commit, in a new closed box (ADR-0044, ADR-0058). */
export interface GateRun {
  /** Absolute; the base commit's copy held by the spine, never the worktree's. */
  readonly checksFile: string;
  /**
   * The box and the commit it holds. The checks get the base, set by the spine, as
   * `XYPE_BASE_SHA`.
   */
  readonly order: BoxOrder;
  readonly timeoutMs: number;
  /** The change's rule band; the checks get it as `XYPE_RULE_BAND`. */
  readonly band: RiskBand;
  /** Hears what takes long; metadata only. */
  readonly report: (line: string) => void;
  readonly onBox?: OnBox;
}

/** A gate's outcome. `log` stays on this machine (the job folder); it never goes to the hub. */
export interface GateResult {
  /** Only exit 0 within the timeout passes. */
  readonly passed: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  /** The last `GATE.maxLog` characters of stdout and stderr together. */
  readonly log: string;
}

/** Runs the project's checks: `checks.sh` in a box, or a fake in tests. */
export interface GateRunner {
  run(gate: GateRun, signal: AbortSignal): Promise<GateResult>;
}

function refuse(why: string): never {
  throw new GateRefusedError(`gate run refused: ${why}`);
}

/** A network or device path (`\\host\…`, `//host/…`, `\\?\…`) is never accepted. */
const DEVICE = /^[\\/]{2}/;
const SHA = /^[0-9a-f]{40}$/;

function checkShape({ checksFile, order, band }: GateRun): void {
  for (const path of [checksFile, order.repository]) {
    if (!isAbsolute(path) || DEVICE.test(path)) refuse('paths must be absolute local paths');
  }
  if (!SHA.test(order.base) || !SHA.test(order.head)) refuse('a commit must be a full id');
  if (!RISK_BANDS.includes(band)) refuse('the band is not known');
}

function checkTimeout(timeoutMs: number): void {
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < GATE.minTimeoutMs ||
    timeoutMs > GATE.maxTimeoutMs
  ) {
    refuse(
      `the timeout must be from ${String(GATE.minTimeoutMs)} to ${String(GATE.maxTimeoutMs)} ms`,
    );
  }
}

/** Checks a gate run before anything starts. */
export async function checkGateRun(gate: GateRun): Promise<void> {
  checkShape(gate);
  checkTimeout(gate.timeoutMs);
  const info = await lstat(gate.checksFile).catch(() => undefined);
  if (info === undefined || info.isSymbolicLink() || !info.isFile()) {
    refuse('the checks file must be a real file');
  }
}
