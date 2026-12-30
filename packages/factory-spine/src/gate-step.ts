import { GATE } from 'xype-config';

import { StageOutputError } from '#spine/errors.ts';
import { escapeHatches } from '#spine/escape-hatches.ts';
import { builtSinceFailure, corrections } from '#spine/job-history.ts';
import type { GateResult } from '#spine/gate.ts';
import type { RiskBand } from '#spine/job.ts';
import { reachBand, reachLine, reachOf, readFirst } from '#spine/reach.ts';
import { higherBand, ruleBand } from '#spine/risk.ts';
import { GATE_HEAD, READ_FIRST, type StageContext, type Step } from '#spine/step-context.ts';
import { isTestPath } from '#spine/test-paths.ts';
import { readRecord } from '#spine/tests-record.ts';

/** The last failed run of the checks; `gate.log` holds the last run, which mostly passed. */
export const FAILED_CHECKS = 'gate-failed.log';
const FAILED_AT = 'gate-failed-at';

/** True when the builder changed or removed a test the project already had. */
async function builderChangedTests(ctx: StageContext): Promise<boolean> {
  const { tests: from } = await readRecord(ctx);
  const known = new Set(await ctx.basePaths());
  const changed = await ctx.changedPaths(from);
  return changed.some((path) => isTestPath(path) && known.has(path));
}

/** The band the rules, the reach and the escape hatches give the change, with the reasons. */
async function bandOfChange(ctx: StageContext): Promise<RiskBand> {
  const { rules } = ctx.base;
  const paths = await ctx.changedPaths();
  const ruled = ruleBand(paths, rules);
  const lines = await ctx.additions();
  const reach = reachOf({ paths, removed: lines.removed, rules }, await ctx.baseCode());
  const wide = reachBand(reach);
  const hatches = [
    ...escapeHatches(lines),
    ...((await builderChangedTests(ctx)) ? ['changed-test'] : []),
  ].map((name) => `escape hatch ${name}`);
  const now = hatches.length > 0 ? 'high' : higherBand(ruled.band, wide);
  // The band never drops, also when a later build takes the risky part out again.
  const band = higherBand(ctx.job.ruleBand, now);
  const kept = band === now ? [] : ['kept from an earlier build of this job'];
  const used = wide === 'low' ? [] : ['a changed file many others use'];
  const reasons = [...ruled.reasons, ...used, ...hatches, ...kept];
  const why = reasons.length === 0 ? 'no rule matched' : reasons.join(', ');
  await ctx.write('rule-band.md', `BAND: ${band}\n\nRules: ${why}\n\nReach: ${reachLine(reach)}\n`);
  await ctx.write(READ_FIRST, readFirst(reach));
  return band;
}

/** How long something took says nothing about whether it failed in the same way. */
const TIMES: readonly (readonly [RegExp, string])[] = [
  // eslint-disable-next-line no-control-regex -- the colours of a terminal
  [/\u001b\[[0-9;]*m/g, ''],
  [/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d\S*/g, '<time>'],
  [/\b\d\d:\d\d:\d\d(?:[.,]\d+)?/g, '<time>'],
  [/\bduration_ms:? \d+(?:\.\d+)?/g, '<time>'],
  [/\b(?:\d+h)?(?:\d+m)?\d+(?:\.\d+)?(?:ms|s|m)\b/g, '<time>'],
  [/\b\d+(?:\.\d+)? (?:ms|sec|seconds|minutes)\b/g, '<time>'],
];
/** Lines that hold nothing but times and their shares. */
const TIMING_LINE = /^\s*(?:Duration|Start at|Time:|(?:real|user|sys)\s+[\d<])/;

/** What a failed run says, apart from its times and the order of what ran side by side. */
function failureOf(log: string): string {
  const all = TIMES.reduce((text, [what, word]) => text.replace(what, word), log).split('\n');
  // The start of a long log is cut off, each time somewhere else.
  const lines = log.length < GATE.maxLog ? all : all.slice(1);
  return lines
    .filter((line) => !TIMING_LINE.test(line))
    .map((line) => line.trim())
    .sort()
    .join('\n');
}

/** The last failed checks: their commit, their exit code, and how far the job was. */
interface Failure {
  readonly head: string;
  readonly exitCode: string;
  readonly events: number;
  readonly log: string;
}

async function lastFailure(ctx: StageContext): Promise<Failure | undefined> {
  const [head, exitCode = '', events] = ((await ctx.read(FAILED_AT)) ?? '').trim().split(' ');
  if (head === undefined || head === '') return undefined;
  return { head, exitCode, events: Number(events), log: (await ctx.read(FAILED_CHECKS)) ?? '' };
}

/**
 * Why more builds would not help: a person has to look. Undefined while the builder may try
 * again. `before` is the failed run before this one.
 */
function whyStop(ctx: StageContext, result: GateResult, before?: Failure): string | undefined {
  if (result.timedOut) return 'the checks ran out of time, which no build can mend';
  const same =
    before !== undefined &&
    // A run that ended before its failure was recorded is no failure of an earlier build.
    before.events < ctx.job.history.length &&
    before.exitCode === String(result.exitCode) &&
    failureOf(before.log) === failureOf(result.log);
  if (same && builtSinceFailure(ctx.job)) {
    return 'the checks failed in the same way as before the last build';
  }
  const { maxCorrections } = ctx.base.config.job;
  if (corrections(ctx.job) < maxCorrections) return undefined;
  return `the checks still fail after ${String(maxCorrections)} corrections`;
}

export const gate: Step = async (ctx) => {
  // The commit those checks failed on: a build that was stopped may have made another since,
  // and left files; the person was told that they go.
  if (ctx.job.history.at(-1)?.event === 'checks.again') {
    const failed = await lastFailure(ctx);
    if (failed !== undefined) await ctx.resetTo(failed.head);
  }
  const before = await ctx.head();
  const band = await bandOfChange(ctx);
  const result = await ctx.runGate(band);
  await ctx.write('gate.log', result.log);
  const after = await ctx.state();
  if (after.head !== before || !after.onBranch) {
    throw new StageOutputError('the checks changed the branch');
  }
  if (!result.passed) {
    const why = whyStop(ctx, result, await lastFailure(ctx));
    const events = String(ctx.job.history.length);
    // Before the log: a run that ends in between must not compare this log with itself.
    await ctx.write(FAILED_AT, `${before} ${String(result.exitCode)} ${events}\n`);
    await ctx.write(FAILED_CHECKS, result.log);
    if (why !== undefined) throw new StageOutputError(why);
    return { type: 'gate.failed' };
  }
  await ctx.write(GATE_HEAD, `${before}\n`);
  return { type: 'gate.passed', band };
};
