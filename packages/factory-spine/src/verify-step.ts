import { parseCheckPlan, type CheckPlan } from '#spine/browser-checks.ts';
import type { BrowserResult } from '#spine/browser-checker.ts';
import { BrowserCheckError, DocumentRefusedError, StageOutputError } from '#spine/errors.ts';
import { leaksIn } from '#spine/leaks.ts';
import { approvedSpec } from '#spine/owner-decisions.ts';
import { changeInputs } from '#spine/review-steps.ts';
import { specItems } from '#spine/stage-docs.ts';
import {
  document,
  expectGateHead,
  need,
  type StageContext,
  type Step,
} from '#spine/step-context.ts';
import type { FactoryEvent } from '#spine/transitions.ts';
import {
  criterionState,
  endingOf,
  REPORT_FILE,
  reportText,
  type CheckedStep,
} from '#spine/verify-report.ts';

/** The checks the spine accepted, kept so a later run can take them again without an agent. */
const CHECKS_FILE = 'verify-checks.json';
/** How often the job had failed to verify when those checks were written. */
const FAILED_BEFORE = 'verify-failed-before';

const failures = (ctx: StageContext): number =>
  ctx.job.history.filter(({ event }) => event === 'verify.failed').length;

/**
 * Refuses to go on when the address does not answer: that says nothing about the change, so
 * the job stays where it is and nothing is paid for.
 */
async function expectAddress(ctx: StageContext): Promise<void> {
  const { problem } = await ctx.browse([{ do: 'open', path: '/' }]);
  if (problem === 'browser') {
    throw new BrowserCheckError('the browser for the checks did not work; nothing was checked');
  }
  if (problem === 'unreachable' || problem === 'timeout') {
    throw new BrowserCheckError(
      'the address in .factory/config.json did not answer, or its certificate is not valid; ' +
        'run again once the change is deployed there',
    );
  }
}

/** One result per check. Only the program's exit code can make one pass. */
async function runChecks(ctx: StageContext, plan: CheckPlan): Promise<readonly CheckedStep[]> {
  const done: CheckedStep[] = [];
  for (const check of plan.checks) {
    let result: BrowserResult = await ctx.browse(check.steps);
    if (result.outcome === 'not-checked') {
      await expectAddress(ctx);
      // The address answers, so this page is what does not work.
      result = { ...result, outcome: 'failed' };
    }
    ctx.report(`${check.criterion} ${endingOf(result)}`);
    done.push({ check, result });
  }
  return done;
}

const proven = (criteria: readonly string[], done: readonly CheckedStep[]): boolean =>
  criteria.every((name) => criterionState(name, done) === 'passed');

async function conclude(
  ctx: StageContext,
  criteria: readonly string[],
  plan: CheckPlan,
  done: readonly CheckedStep[],
): Promise<FactoryEvent> {
  await ctx.write(REPORT_FILE, reportText(criteria, plan, done));
  const open = criteria.filter((name) => criterionState(name, done) !== 'passed');
  ctx.report(
    `${String(criteria.length - open.length)} of ${String(criteria.length)} criteria passed`,
  );
  return { type: proven(criteria, done) ? 'verify.passed' : 'verify.failed' };
}

/** The verifier's checks, read strictly and kept in the form the spine read them. */
async function writeChecks(
  ctx: StageContext,
  criteria: readonly string[],
  previous: Readonly<Record<string, string>>,
): Promise<CheckPlan> {
  const inputs = {
    ...(await changeInputs(ctx)),
    'build.md': await need(ctx, 'build.md'),
    ...previous,
  };
  const run = { agent: 'verifier', inputs, expect: 'any', saveAs: 'verifier.json' } as const;
  const plan = await document(ctx, run, ({ text }) => {
    const read = parseCheckPlan(text, criteria);
    const leaks = leaksIn(JSON.stringify(read));
    if (leaks.length > 0) {
      throw new DocumentRefusedError(`the agent's checks.json holds ${leaks.join(', ')}`);
    }
    return read;
  });
  await ctx.write(FAILED_BEFORE, String(failures(ctx)));
  // Compact, so it is never longer than the document that was accepted.
  await ctx.write(CHECKS_FILE, JSON.stringify(plan));
  return plan;
}

/**
 * Checks the approved spec's criteria against the deployed change. The agent writes the
 * checks as data, the spine runs them. Checks are written anew only after a person resumed the
 * job, and only when they still do not prove every criterion: an agent that could rewrite them
 * by itself would end with checks that pass.
 */
export const verify: Step = async (ctx) => {
  if (ctx.base.config.verify === undefined) return { type: 'verify.skipped' };
  await expectGateHead(ctx);
  const spec = await approvedSpec((name) => ctx.read(name));
  const criteria = specItems(spec).filter((item) => item.startsWith('C'));
  if (criteria.length === 0) throw new StageOutputError('the spec has no criterion to check');
  await expectAddress(ctx);
  const kept = await ctx.read(CHECKS_FILE);
  let previous: Readonly<Record<string, string>> = {};
  if (kept !== undefined) {
    const plan = parseCheckPlan(kept, criteria);
    // A `verify.failed` since they were written means that a person has resumed after it.
    const judged = failures(ctx) > Number((await ctx.read(FAILED_BEFORE)) ?? Infinity);
    const done = await runChecks(ctx, plan);
    if (!judged || proven(criteria, done)) return conclude(ctx, criteria, plan, done);
    previous = { 'previous-checks.json': kept, 'last-result.md': reportText(criteria, plan, done) };
  }
  const plan = await writeChecks(ctx, criteria, previous);
  return conclude(ctx, criteria, plan, await runChecks(ctx, plan));
};
