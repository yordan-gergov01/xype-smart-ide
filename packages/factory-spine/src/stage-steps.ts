import { DocumentRefusedError, StageOutputError } from '#spine/errors.ts';
import { escapeHatches } from '#spine/escape-hatches.ts';
import type { RiskBand, Stage } from '#spine/job.ts';
import { causeOf, hasOpenReview, sinceBuildStart } from '#spine/job-history.ts';
import { approvedSpec, PREVIOUS_SPEC } from '#spine/owner-decisions.ts';
import { pr } from '#spine/pr-step.ts';
import { pullTitle } from '#spine/public-text.ts';
import { leaksIn, leaksOf } from '#spine/leaks.ts';
import { review, reviewInputs, risk } from '#spine/review-steps.ts';
import { reachBand, reachLine, reachOf, readFirst } from '#spine/reach.ts';
import { higherBand, ruleBand } from '#spine/risk.ts';
import { projectDocs } from '#spine/project-docs.ts';
import { checkIntake, checkSpec, riskGuess } from '#spine/stage-docs.ts';
import { firstWord } from '#spine/stage-io.ts';
import {
  BUILD_PROBLEM,
  BUILT_SPEC,
  checked,
  DISPUTE,
  GATE_HEAD,
  issueInputs,
  LAST_PROBLEM,
  document,
  need,
  OPEN_FINDINGS,
  READ_FIRST,
  TESTS_DOC,
  type StageContext,
  type Step,
  type StepStage,
} from '#spine/step-context.ts';
import { protectedTests, readRecord } from '#spine/tests-record.ts';
import { startOver, tests } from '#spine/tests-step.ts';
import { isTestPath } from '#spine/test-paths.ts';
import { verify } from '#spine/verify-step.ts';
import type { FileRange } from '#spine/work-commit.ts';

/** Failed gates in a row before the job needs a person. */
export const MAX_GATE_FAILURES = 3;

/** The last failed run of the checks; `gate.log` holds the last run, which mostly passed. */
export const FAILED_CHECKS = 'gate-failed.log';
const intake: Step = async (ctx) => {
  const inputs = await issueInputs(ctx);
  const run = { agent: 'intake', inputs, expect: 'decision', saveAs: 'intake.md' } as const;
  const docs = projectDocs(await ctx.basePaths());
  const decision = await document(ctx, run, ({ text, word }) => {
    checkIntake(text, word, docs);
    return word;
  });
  if (decision === 'accept') return { type: 'intake.accepted' };
  return { type: decision === 'reject' ? 'intake.rejected' : 'intake.needs-info' };
};

const spec: Step = async (ctx) => {
  const intakeText = await need(ctx, 'intake.md');
  const guess = riskGuess(intakeText);
  // The writer reads the project as it is, not what an earlier build made of it.
  await ctx.resetTo(ctx.base.sha);
  await ctx.write(BUILT_SPEC, '');
  const inputs = { ...(await issueInputs(ctx)), 'intake.md': intakeText };
  const previous = await ctx.read(PREVIOUS_SPEC);
  if (previous !== undefined) Object.assign(inputs, { [PREVIOUS_SPEC]: previous });
  const run = { agent: 'spec-writer', inputs, expect: 'title', saveAs: 'spec.md' } as const;
  await document(ctx, run, ({ text }) => {
    checkSpec(text, guess);
    pullTitle(text);
    // The spec is published as written.
    const leaks = leaksIn(text);
    if (leaks.length > 0) {
      throw new DocumentRefusedError(`the agent's spec.md holds ${leaks.join(', ')}`);
    }
  });
  return { type: 'spec.written' };
};

async function buildInputs(ctx: StageContext, spec: string): Promise<Record<string, string>> {
  const inputs: Record<string, string> = { 'spec.md': spec };
  const about = (await ctx.read(TESTS_DOC)) ?? '';
  if (about !== '') inputs[TESTS_DOC] = about;
  const problem = (await ctx.read(BUILD_PROBLEM)) ?? '';
  if (problem !== '') inputs[LAST_PROBLEM] = problem;
  if (causeOf(ctx.job) === 'gate.failed') inputs['gate.log'] = (await ctx.read('gate.log')) ?? '';
  // The reviewers' findings stay with every build of the round, also after a failed gate.
  if (hasOpenReview(ctx.job)) Object.assign(inputs, await reviewInputs(ctx, ctx.job.reviewRound));
  return inputs;
}

/** True while the branch holds what was reviewed, or that with new tests alone. */
async function nothingNew(ctx: StageContext): Promise<boolean> {
  const { start } = await readRecord(ctx);
  return [(await ctx.read(GATE_HEAD))?.trim(), start].includes(await ctx.head());
}

/** Findings that stood on a commit are not settled by reviewing that commit again. */
async function expectNewWork(ctx: StageContext): Promise<void> {
  if (!hasOpenReview(ctx.job) || (await ctx.read(OPEN_FINDINGS)) === '') return;
  if (await nothingNew(ctx))
    throw new StageOutputError('the builder changed nothing after the review');
}

/** What must hold for the builder's work once it is committed. */
async function checkBuild(ctx: StageContext): Promise<void> {
  // Work of an earlier try counts: that run may have stopped right after its commit, or
  // the checks failed for a reason outside the project. So do tests alone: the issue may ask
  // for nothing else, and the checks say whether they pass.
  if ((await ctx.changedPaths()).length === 0)
    throw new StageOutputError('the builder changed nothing');
  await expectNewWork(ctx);
  if (!(await ctx.containsBase()))
    throw new StageOutputError('the branch no longer holds its base');
  // Said to the builder now: at the pull request only a new spec could still change the code.
  const leaks = leaksOf((await ctx.additions()).added, await ctx.basePaths());
  if (leaks.length > 0) throw new StageOutputError(`the change holds ${leaks.join(', ')}`);
}

/** The builder's work so far, kept while the test writer answers its dispute. */
async function keepUnfinished(ctx: StageContext, keep: readonly FileRange[]): Promise<void> {
  await ctx.commit('factory build, not finished', { keep });
  // What the reviewers found may be settled in it, or in a build whose checks failed since; the
  // next build then has nothing to add.
  if (!(await nothingNew(ctx))) await ctx.write(OPEN_FINDINGS, '');
}

const build: Step = async (ctx) => {
  const spec = await approvedSpec((name) => ctx.read(name));
  // Nothing to do after the test writer; a job approved before there was one starts here.
  await startOver(ctx, spec);
  // The tests go back in as their writer left them, whatever the builder did to them.
  const keep = await protectedTests(ctx);
  const notes = await ctx.agent('builder', await buildInputs(ctx, spec), 'any', 'build.md');
  if (firstWord(notes.text, 'dispute') !== undefined) {
    await checked(ctx, () => keepUnfinished(ctx, keep), BUILD_PROBLEM);
    await ctx.write(DISPUTE, notes.text);
    return { type: 'build.disputed' };
  }
  const commit = async (): Promise<void> => {
    await ctx.commit('factory build', { keep });
    await checkBuild(ctx);
  };
  await checked(ctx, commit, BUILD_PROBLEM);
  return { type: 'build.done' };
};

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

const gate: Step = async (ctx) => {
  const before = await ctx.head();
  const band = await bandOfChange(ctx);
  const result = await ctx.runGate(band);
  await ctx.write('gate.log', result.log);
  const after = await ctx.state();
  if (after.head !== before || !after.onBranch) {
    throw new StageOutputError('the checks changed the branch');
  }
  if (!result.passed) {
    await ctx.write(FAILED_CHECKS, result.log);
    const failures = sinceBuildStart(ctx.job).filter((event) => event === 'gate.failed').length;
    if (failures + 1 >= MAX_GATE_FAILURES) {
      throw new StageOutputError(`the gate failed ${String(MAX_GATE_FAILURES)} times in a row`);
    }
    return { type: 'gate.failed' };
  }
  await ctx.write(GATE_HEAD, `${before}\n`);
  return { type: 'gate.passed', band };
};

export const STEPS: Readonly<Record<StepStage, Step>> = {
  intake,
  spec,
  tests,
  build,
  gate,
  review,
  risk,
  pr,
  verify,
};

export function isStepStage(stage: Stage): stage is StepStage {
  return Object.hasOwn(STEPS, stage);
}
