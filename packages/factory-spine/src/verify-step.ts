import {
  expectAddress,
  FAILED_BEFORE,
  failures,
  goalAt,
  proveCriteria,
} from '#spine/prove-criteria.ts';
import type { Step } from '#spine/step-context.ts';
import { REPORT_FILE } from '#spine/verify-report.ts';

/**
 * Checks the approved spec's criteria against the merged and deployed change. Checks are
 * corrected only after a person resumed the job.
 */
export const verify: Step = async (ctx) => {
  const { verify: config } = ctx.base.config;
  if (config === undefined) return { type: 'verify.skipped' };
  const goal = await goalAt(ctx, config.address);
  await expectAddress(ctx, config.address);
  // A `verify.failed` since the checks were written means that a person has resumed after it.
  const judged = failures(ctx) > Number((await ctx.read(FAILED_BEFORE)) ?? Infinity);
  const proof = await proveCriteria(ctx, goal, () => judged);
  await ctx.write(REPORT_FILE, proof.report);
  const [passed, total] = [proof.passed.length, goal.criteria.length];
  ctx.report(`${String(passed)} of ${String(total)} criteria passed`);
  return { type: passed === total ? 'verify.passed' : 'verify.failed' };
};
