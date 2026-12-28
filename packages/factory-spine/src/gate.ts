import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { GateRefusedError } from '#spine/errors.ts';
import { RISK_BANDS, type RiskBand } from '#spine/job.ts';

/** One gate run: the project's checks against a job's worktree (ADR-0044). */
export interface GateRun {
  /** Absolute; the base commit's copy held by the spine, never the worktree's. */
  readonly checksFile: string;
  /** Absolute; the job's worktree. */
  readonly cwd: string;
  /**
   * The commit the job branched from (40 hex characters), set by the spine; the checks
   * get it as `XYPE_BASE_SHA`, so they never trust a ref the worktree could move.
   */
  readonly baseSha: string;
  readonly timeoutMs: number;
  /** The change's rule band; the checks get it as `XYPE_RULE_BAND`. */
  readonly band: RiskBand;
}

/** A gate's outcome. `log` stays on this machine (the job folder); it never goes to the hub. */
export interface GateResult {
  /** Only exit 0 within the timeout passes. */
  readonly passed: boolean;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  /** The last `MAX_GATE_LOG_CHARS` characters of stdout and stderr together. */
  readonly log: string;
}

/** Runs the project's checks: a shell with `checks.sh`, or a fake in tests. */
export interface GateRunner {
  run(gate: GateRun, signal: AbortSignal): Promise<GateResult>;
}

export const MAX_GATE_LOG_CHARS = 64 * 1024;
/** For a whole test suite on a small, busy machine; it only has to end checks that hang. */
export const DEFAULT_GATE_TIMEOUT_MS = 60 * 60 * 1000;
export const MIN_GATE_TIMEOUT_MS = 1000;
export const MAX_GATE_TIMEOUT_MS = 2 * 60 * 60 * 1000;

function refuse(why: string): never {
  throw new GateRefusedError(`gate run refused: ${why}`);
}

/** A network or device path (`\\host\…`, `//host/…`, `\\?\…`) is never accepted. */
const DEVICE = /^[\\/]{2}/;

function checkShape(gate: GateRun): void {
  for (const path of [gate.checksFile, gate.cwd]) {
    if (!isAbsolute(path) || DEVICE.test(path)) refuse('paths must be absolute local paths');
  }
  if (!/^[0-9a-f]{40}$/.test(gate.baseSha)) refuse('the base must be a full commit id');
  if (!RISK_BANDS.includes(gate.band)) refuse('the band is not known');
}

/** Compares the folders with links resolved, so a link cannot place the file inside. */
async function checkOutside(gate: GateRun): Promise<void> {
  const real = async (path: string): Promise<string | undefined> =>
    realpath(path).catch(() => undefined);
  const [cwd, checks] = await Promise.all([real(gate.cwd), real(gate.checksFile)]);
  if (cwd === undefined || !(await lstat(cwd)).isDirectory()) refuse('the worktree is missing');
  if (checks === undefined) refuse('the checks file is missing');
  const inside = relative(resolve(cwd), resolve(checks));
  const outside = inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside);
  if (!outside) refuse('the checks file must come from outside the worktree');
}

function checkTimeout(timeoutMs: number): void {
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_GATE_TIMEOUT_MS ||
    timeoutMs > MAX_GATE_TIMEOUT_MS
  ) {
    refuse('the timeout must be from 1 second to 2 hours');
  }
}

/** Checks a gate run before anything starts. */
export async function checkGateRun(gate: GateRun): Promise<void> {
  checkShape(gate);
  checkTimeout(gate.timeoutMs);
  await checkOutside(gate);
  const info = await lstat(gate.checksFile).catch(() => undefined);
  if (info === undefined || info.isSymbolicLink() || !info.isFile()) {
    refuse('the checks file must be a real file');
  }
}
