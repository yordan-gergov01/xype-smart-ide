import { DocumentRefusedError, StageOutputError } from '#spine/errors.ts';
import { escapeHatches } from '#spine/escape-hatches.ts';
import type { Job, RiskBand, Stage } from '#spine/job.ts';
import { approvedSpec, digestOf, OWNER_NOTES, PREVIOUS_SPEC } from '#spine/owner-decisions.ts';
import { pr } from '#spine/pr-step.ts';
import { pullTitle } from '#spine/public-text.ts';
import { clashes } from '#spine/property-tests.ts';
import { leaksIn, leaksOf } from '#spine/leaks.ts';
import { clearReviews, review, reviewInputs, risk } from '#spine/review-steps.ts';
import { reachBand, reachLine, reachOf, readFirst } from '#spine/reach.ts';
import { higherBand, ruleBand } from '#spine/risk.ts';
import { projectDocs } from '#spine/project-docs.ts';
import { checkIntake, checkSpec, riskGuess, specTests } from '#spine/stage-docs.ts';
import {
  checked,
  GATE_HEAD,
  LAST_PROBLEM,
  document,
  need,
  READ_FIRST,
  type StageContext,
  type Step,
  type StepStage,
} from '#spine/step-context.ts';
import { verify } from '#spine/verify-step.ts';
import type { ProjectFile } from '#spine/work-commit.ts';

/** Failed gates in a row before the job needs a person. */
export const MAX_GATE_FAILURES = 3;

const NO_ISSUE = '(No issue text: this job was created by hand.)\n';

/** Events since the build last started fresh: spec approval, review changes or a resume. */
function sinceBuildStart(job: Job): readonly string[] {
  const events = job.history.map((entry) => entry.event);
  const starts = ['spec.approved', 'review.changes', 'resume'].map((e) => events.lastIndexOf(e));
  return events.slice(Math.max(...starts) + 1);
}

/** The event that sent the job to build, skipping a failure and the resume after it. */
function buildCause(job: Job): string | undefined {
  const skip = new Set(['stage.failed', 'resume']);
  return job.history.findLast((entry) => !skip.has(entry.event))?.event;
}

/** True when a review asked for changes since the spec was last approved. */
function hasOpenReview(job: Job): boolean {
  const events = job.history.map((entry) => entry.event);
  return events.lastIndexOf('review.changes') > events.lastIndexOf('spec.approved');
}

/** The issue and, where there are any, the person's notes. */
async function issueInputs(ctx: StageContext): Promise<Record<string, string>> {
  const inputs: Record<string, string> = { 'issue.md': (await ctx.read('issue.md')) ?? NO_ISSUE };
  const notes = (await ctx.read(OWNER_NOTES)) ?? '';
  if (notes !== '') inputs[OWNER_NOTES] = notes;
  return inputs;
}

/** The digest of the spec the branch was started for; empty when it has to start over. */
const BUILT_SPEC = 'build-spec';
/** The last failed run of the checks; `gate.log` holds the last run, which mostly passed. */
export const FAILED_CHECKS = 'gate-failed.log';
/** Why the spine refused the last build; the builder gets it as `last-problem.md`. */
const BUILD_PROBLEM = 'build-problem.md';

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
  await ctx.resetToBase();
  await ctx.write(BUILT_SPEC, '');
  const inputs = { ...(await issueInputs(ctx)), 'intake.md': intakeText };
  const previous = await ctx.read(PREVIOUS_SPEC);
  if (previous !== undefined) Object.assign(inputs, { [PREVIOUS_SPEC]: previous });
  const run = { agent: 'spec-writer', inputs, expect: 'title', saveAs: 'spec.md' } as const;
  await document(ctx, run, async ({ text }) => {
    checkSpec(text, guess);
    pullTitle(text);
    // The spec and its tests are published as written, and no builder may change them.
    const leaks = leaksIn(text);
    if (leaks.length > 0) {
      throw new DocumentRefusedError(`the agent's spec.md holds ${leaks.join(', ')}`);
    }
    const tests = specTests(text);
    const project = tests.length > 0 ? await ctx.basePaths() : [];
    if (tests.some(({ path }) => clashes(path, project))) {
      throw new DocumentRefusedError(`the agent's spec.md has a property test that already exists`);
    }
  });
  return { type: 'spec.written' };
};

/** A new approved spec starts the branch over: the base, then the spec's property tests. */
async function startBranch(ctx: StageContext, spec: string): Promise<readonly ProjectFile[]> {
  const tests = specTests(spec);
  const digest = digestOf(spec);
  if ((await ctx.read(BUILT_SPEC))?.trim() !== digest) {
    await ctx.resetToBase();
    if (tests.length > 0) await ctx.commit(tests, 'add the approved property tests');
    await ctx.write(BUILD_PROBLEM, '');
    await clearReviews(ctx);
    await ctx.write(BUILT_SPEC, `${digest}\n`);
  }
  return tests;
}

const build: Step = async (ctx) => {
  const spec = await approvedSpec((name) => ctx.read(name));
  const tests = await startBranch(ctx, spec);
  const inputs: Record<string, string> = { 'spec.md': spec };
  const problem = (await ctx.read(BUILD_PROBLEM)) ?? '';
  if (problem !== '') inputs[LAST_PROBLEM] = problem;
  const last = buildCause(ctx.job);
  if (last === 'gate.failed') inputs['gate.log'] = (await ctx.read('gate.log')) ?? '';
  // The reviewers' findings stay with every build of the round, also after a failed gate.
  if (hasOpenReview(ctx.job)) Object.assign(inputs, await reviewInputs(ctx, ctx.job.reviewRound));
  await ctx.agent('builder', inputs, 'any', 'build.md');
  const commit = async (): Promise<void> => {
    // The approved tests go back in as approved, whatever the builder did to them.
    await ctx.commit(tests, 'factory build');
    // Work of an earlier try counts: that run may have stopped right after its commit, or
    // the checks failed for a reason outside the project.
    const approved = new Set(tests.map((test) => test.path));
    if ((await ctx.changedPaths()).every((path) => approved.has(path)))
      throw new StageOutputError('the builder changed nothing');
    // Findings that stood on a commit are not settled by reviewing that commit again.
    if (hasOpenReview(ctx.job) && (await ctx.head()) === (await ctx.read(GATE_HEAD))?.trim())
      throw new StageOutputError('the builder changed nothing after the review');
    if (!(await ctx.containsBase()))
      throw new StageOutputError('the branch no longer holds its base');
    // Said to the builder now: at the pull request only a new spec could still change the code.
    const leaks = leaksOf((await ctx.additions()).added, await ctx.basePaths());
    if (leaks.length > 0) throw new StageOutputError(`the change holds ${leaks.join(', ')}`);
  };
  await checked(ctx, commit, BUILD_PROBLEM);
  return { type: 'build.done' };
};

/** The band the rules, the reach and the escape hatches give the change, with the reasons. */
async function bandOfChange(ctx: StageContext): Promise<RiskBand> {
  const { rules } = ctx.base;
  const paths = await ctx.changedPaths();
  const ruled = ruleBand(paths, rules);
  const { added, removed, deleted } = await ctx.additions();
  const reach = reachOf({ paths, removed, rules }, await ctx.baseCode());
  const wide = reachBand(reach);
  const hatches = escapeHatches(added, deleted).map((name) => `escape hatch ${name}`);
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
