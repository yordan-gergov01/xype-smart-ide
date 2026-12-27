import { parseCheckPlan, type CheckPlan } from '#spine/browser-checks.ts';
import type { BrowserResult } from '#spine/browser-checker.ts';
import { BrowserCheckError, DocumentRefusedError, StageOutputError } from '#spine/errors.ts';
import { leaksIn } from '#spine/leaks.ts';
import { approvedSpec, digestOf } from '#spine/owner-decisions.ts';
import { changeInputs } from '#spine/review-steps.ts';
import { specItems } from '#spine/stage-docs.ts';
import { document, expectGateHead, need, type StageContext } from '#spine/step-context.ts';
import { criterionState, endingOf, reportText, type CheckedStep } from '#spine/verify-report.ts';

/** The checks the spine accepted, kept so a later run can take them again without an agent. */
const CHECKS_FILE = 'verify-checks.json';
/** How often the job had failed to verify when those checks were written. */
export const FAILED_BEFORE = 'verify-failed-before';

export const failures = (ctx: StageContext): number =>
  ctx.job.history.filter(({ event }) => event === 'verify.failed').length;

const SIGN_IN_NOTE =
  'A test account exists. The program signs it in before the first step of every check with ' +
  '`"signedIn": true`. Leave the field out where a visitor without an account is meant.\n';

/** The approved spec's criteria, to be proven at one address. */
export interface Goal {
  readonly criteria: readonly string[];
  readonly spec: string;
  readonly address: string;
}

export interface Proof {
  /** The names of the criteria whose checks all passed. */
  readonly passed: readonly string[];
  readonly report: string;
  /** The digest of the checks that were run. */
  readonly checks: string;
}

export async function goalAt(ctx: StageContext, address: string): Promise<Goal> {
  await expectGateHead(ctx);
  const spec = await approvedSpec((name) => ctx.read(name));
  const criteria = specItems(spec).filter((item) => item.startsWith('C'));
  if (criteria.length === 0) throw new StageOutputError('the spec has no criterion to check');
  return { criteria, spec: digestOf(spec), address };
}

/**
 * Refuses to go on when the address does not answer or the test account cannot sign in: that
 * says nothing about the change, so the job stays where it is and nothing is paid for.
 */
export async function expectAddress(ctx: StageContext, address: string): Promise<void> {
  const signedIn = ctx.base.config.verify?.signIn !== undefined;
  const { problem } = await ctx.browse([{ do: 'open', path: '/' }], { address, signedIn });
  if (problem === 'browser') {
    throw new BrowserCheckError('the browser for the checks did not work; nothing was checked');
  }
  if (problem === 'unreachable' || problem === 'timeout') {
    throw new BrowserCheckError(
      `${address} did not answer, or its certificate is not valid; ` +
        'run again once the change is deployed there',
    );
  }
  if (problem === 'sign-in') {
    throw new BrowserCheckError(
      `the test account could not sign in at ${address}; look at the page yourself, then ` +
        'compare verify.sign_in in .factory/config.json, or save-test-account again',
    );
  }
}

/** One result per check. Only the program's exit code can make one pass. */
async function runChecks(
  ctx: StageContext,
  { address }: Goal,
  plan: CheckPlan,
): Promise<readonly CheckedStep[]> {
  const done: CheckedStep[] = [];
  for (const check of plan.checks) {
    const at = { address, signedIn: check.signedIn === true };
    let result: BrowserResult = await ctx.browse(check.steps, at);
    if (result.outcome === 'not-checked' || result.problem === 'sign-in') {
      await expectAddress(ctx, address);
      // The account can sign in, so this was an outage or a limit of the sign-in page.
      if (result.problem === 'sign-in') result = await ctx.browse(check.steps, at);
      // The address answers, so this page is what does not work.
      result = { ...result, outcome: result.outcome === 'passed' ? 'passed' : 'failed' };
    }
    ctx.report(`${check.criterion} ${endingOf(result)}`);
    done.push({ check, result });
  }
  return done;
}

const passedOf = ({ criteria }: Goal, done: readonly CheckedStep[]): readonly string[] =>
  criteria.filter((name) => criterionState(name, done) === 'passed');

async function prove(ctx: StageContext, goal: Goal, plan: CheckPlan): Promise<Proof> {
  const done = await runChecks(ctx, goal, plan);
  const report = reportText(goal.criteria, plan, done);
  return { passed: passedOf(goal, done), report, checks: digestOf(JSON.stringify(plan)) };
}

/** The verifier's checks, read strictly and kept in the form the spine read them. */
async function writeChecks(
  ctx: StageContext,
  { criteria, spec }: Goal,
  previous: Readonly<Record<string, string>>,
): Promise<CheckPlan> {
  const canSignIn = ctx.base.config.verify?.signIn !== undefined;
  const inputs = {
    ...(await changeInputs(ctx)),
    'build.md': await need(ctx, 'build.md'),
    ...(canSignIn && { 'sign-in.md': SIGN_IN_NOTE }),
    ...previous,
  };
  const run = { agent: 'verifier', inputs, expect: 'any', saveAs: 'verifier.json' } as const;
  const plan = await document(ctx, run, ({ text }) => {
    const read = parseCheckPlan(text, criteria, canSignIn);
    const leaks = leaksIn(JSON.stringify(read));
    if (leaks.length > 0) {
      throw new DocumentRefusedError(`the agent's checks.json holds ${leaks.join(', ')}`);
    }
    return read;
  });
  // Before the checks: cut off in between, the old ones count as not judged.
  await ctx.write(FAILED_BEFORE, String(failures(ctx)));
  // Compact, so the plan is never longer than the document that was accepted.
  await ctx.write(CHECKS_FILE, `${spec}\n${JSON.stringify(plan)}`);
  return plan;
}

/** The kept checks, only when they were written for the spec that is approved now. */
async function keptChecks(ctx: StageContext, { spec }: Goal): Promise<string | undefined> {
  const text = await ctx.read(CHECKS_FILE);
  // Written before checks ran ahead of the merge: after it no spec can change any more.
  if (text?.startsWith('{') === true) return ctx.job.stage === 'verify' ? text : undefined;
  const [from, plan] = (text ?? '').split('\n');
  return from === spec ? plan : undefined;
}

/**
 * Checks the approved spec's criteria at the address. The agent writes the checks as data, the
 * spine runs them. Kept checks are run first; they are written anew only when they still do
 * not prove every criterion and `judged` says that a person has seen these very checks fail:
 * an agent that could rewrite them by itself would end with checks that pass.
 */
export async function proveCriteria(
  ctx: StageContext,
  goal: Goal,
  judged: (checks: string) => boolean,
): Promise<Proof> {
  const canSignIn = ctx.base.config.verify?.signIn !== undefined;
  const kept = await keptChecks(ctx, goal);
  let previous: Readonly<Record<string, string>> = {};
  if (kept !== undefined) {
    const proof = await prove(ctx, goal, parseCheckPlan(kept, goal.criteria, canSignIn));
    if (!judged(proof.checks) || proof.passed.length === goal.criteria.length) return proof;
    previous = { 'previous-checks.json': kept, 'last-result.md': proof.report };
  }
  return prove(ctx, goal, await writeChecks(ctx, goal, previous));
}
