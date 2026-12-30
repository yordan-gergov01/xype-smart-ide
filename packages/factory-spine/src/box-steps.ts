import type { Box, Boxes, BoxOrder } from '#spine/box/box.ts';
import type { GateResult, GateRun, GateRunner } from '#spine/gate.ts';
import { loadBox, type JobBase } from '#spine/job-base.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job, RiskBand } from '#spine/job.ts';
import { factsOf, type OnBox } from '#spine/run-facts.ts';
import type { ClaudeRunner, OnBusy, OnTool, StageResult, StageRun } from '#spine/runner.ts';
import type { Worktree, Worktrees } from '#spine/worktrees.ts';

/** Whether a job at this stage can still come to one that runs commands. */
export const needsBox = ({ stage }: Pick<Job, 'stage'>): boolean =>
  stage !== 'pr' && stage !== 'merge' && stage !== 'verify';

export interface BoxDeps {
  readonly folder: JobFolder;
  readonly trees: Worktrees;
  readonly boxes: Boxes;
  readonly runner: ClaudeRunner;
  readonly gate: GateRunner;
}

export interface BoxAt {
  readonly job: Job;
  readonly base: JobBase;
  readonly tree: Worktree;
  readonly signal: AbortSignal;
  readonly report: (line: string) => void;
}

/** Refuses a job whose commands could not run in a box, before any agent is paid for. */
export async function readyBoxes(deps: BoxDeps, job: Job, signal: AbortSignal): Promise<void> {
  if (!needsBox(job)) return;
  await loadBox(deps.folder, job.id);
  await deps.boxes.ready(signal);
  await deps.boxes.sweep(deps.trees.key);
}

async function orderOf({ folder, trees }: BoxDeps, at: BoxAt): Promise<BoxOrder> {
  const { job, base, tree } = at;
  const box = await loadBox(folder, job.id);
  const head = await trees.head(tree);
  return { ...box, label: trees.key, repository: trees.root, base: base.sha, head };
}

/** Who hears what happens while an agent works. */
export interface Watched {
  readonly onTool: OnTool;
  readonly onBusy: OnBusy;
  readonly onBox: OnBox;
}

/** Runs an agent that works on the project's files, with a box for its commands. */
export async function runInBox(
  deps: BoxDeps,
  at: BoxAt,
  stage: StageRun,
  { onTool, onBusy, onBox }: Watched,
): Promise<StageResult> {
  const { signal, tree, report } = at;
  const box: Box = await deps.boxes.open(await orderOf(deps, at), report, signal);
  try {
    if (box.installed.exitCode !== 0) report('install.sh failed; the agent is told');
    return await deps.runner.run({ ...stage, box: box.server(tree.path) }, signal, onTool, onBusy);
  } finally {
    onBox(await factsOf(box));
    await box.close();
  }
}

export interface ChecksOrder {
  readonly band: RiskBand;
  readonly timeoutMs: number;
  readonly onBox: OnBox;
}

/** The checks, then from the medium band on the deep checks, each in a box of its own. */
export async function runChecks(
  deps: BoxDeps,
  at: BoxAt,
  { band, timeoutMs, onBox }: ChecksOrder,
): Promise<GateResult> {
  const { base, signal, report } = at;
  const order = await orderOf(deps, at);
  const run = (checksFile: string): Promise<GateResult> => {
    const gate: GateRun = { checksFile, order, timeoutMs, band, report, onBox };
    return deps.gate.run(gate, signal);
  };
  const checks = await run(base.checksFile);
  if (!checks.passed || band === 'low' || base.deepChecksFile === undefined) return checks;
  const deep = await run(base.deepChecksFile);
  const log = `${checks.log}\n--- deep checks ---\n${deep.log}`;
  return { ...deep, durationMs: checks.durationMs + deep.durationMs, log };
}

/** How the checks ended, for the person who watches. */
export function endingOf({ passed, timedOut, durationMs }: GateResult): string {
  const how = passed ? 'passed' : timedOut ? 'ran out of time' : 'failed';
  return `the checks ${how} after ${String(Math.round(durationMs / 1000))} s`;
}
