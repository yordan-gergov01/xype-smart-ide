import { REVIEW_LENSES, type AgentName, type ReviewLens } from 'factory-pack';

import { StageOutputError } from '#spine/errors.ts';
import type { GateResult } from '#spine/gate.ts';
import type { JobBase } from '#spine/job-base.ts';
import type { Job, RiskBand, Stage } from '#spine/job.ts';
import { escapeHatches, type AddedLines } from '#spine/escape-hatches.ts';
import { approvedSpec, digestOf, OWNER_NOTES, PREVIOUS_SPEC } from '#spine/owner-decisions.ts';
import { higherBand, ruleBand } from '#spine/risk.ts';
import { checkIntake, checkSpec, riskGuess, specTests } from '#spine/stage-docs.ts';
import { clashes } from '#spine/property-tests.ts';
import type { FirstLine, StageOutput } from '#spine/stage-io.ts';
import type { FactoryEvent } from '#spine/transitions.ts';
import type { ProjectFile } from '#spine/work-commit.ts';
import type { TreeState } from '#spine/worktrees.ts';

/** What a stage step may do; the orchestrator implements it for one job and one run. */
export interface StageContext {
  readonly job: Job;
  readonly base: JobBase;
  /** Runs an agent with these inputs, checks its output and saves it in the job folder. */
  agent(
    name: AgentName,
    inputs: Readonly<Record<string, string>>,
    expect: FirstLine,
    saveAs: string,
  ): Promise<StageOutput>;
  read(name: string): Promise<string | undefined>;
  write(name: string, text: string): Promise<void>;
  runGate(): Promise<GateResult>;
  /** Paths the job's branch changed since the base. */
  changedPaths(): Promise<string[]>;
  head(): Promise<string>;
  state(): Promise<TreeState>;
  /** The branch's diff against the base, size-capped, for agents that cannot run git. */
  diff(): Promise<string>;
  /** The lines the branch adds since the base, and the files it deletes. */
  additions(): Promise<{ readonly added: AddedLines; readonly deleted: readonly string[] }>;
  /** Puts the branch and the worktree back to the base commit. */
  resetToBase(): Promise<void>;
  /** Commits the worktree with `files` as given; false when nothing changed. */
  commit(files: readonly ProjectFile[], about: string): Promise<boolean>;
  /** Every file of the base commit. */
  basePaths(): Promise<readonly string[]>;
  /** The branch still contains the base commit. */
  containsBase(): Promise<boolean>;
}

export type StepStage = Extract<Stage, 'intake' | 'spec' | 'build' | 'gate' | 'review' | 'risk'>;
export type Step = (ctx: StageContext) => Promise<FactoryEvent>;

/** Failed gates in a row before the job needs a person. */
export const MAX_GATE_FAILURES = 3;

const NO_ISSUE = '(No issue text: this job was created by hand.)\n';

async function need(ctx: StageContext, name: string): Promise<string> {
  const text = await ctx.read(name);
  if (text === undefined) throw new StageOutputError(`the job has no ${name}`);
  return text;
}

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

/** Why the spine refused the stage's last document; empty after an accepted one. */
const LAST_PROBLEM = 'last-problem.md';

/** The issue and, where there are any, the person's notes and the last refusal's reason. */
async function issueInputs(ctx: StageContext): Promise<Record<string, string>> {
  const inputs: Record<string, string> = { 'issue.md': (await ctx.read('issue.md')) ?? NO_ISSUE };
  for (const name of [OWNER_NOTES, LAST_PROBLEM]) {
    const text = (await ctx.read(name)) ?? '';
    if (text !== '') inputs[name] = text;
  }
  return inputs;
}

/** Runs a check of the agent's work and keeps its complaint for the agent's next try. */
async function checked(
  ctx: StageContext,
  check: () => void | Promise<void>,
  problem = LAST_PROBLEM,
): Promise<void> {
  try {
    await check();
  } catch (error) {
    if (error instanceof StageOutputError) await ctx.write(problem, `${error.message}\n`);
    throw error;
  }
  await ctx.write(problem, '');
}

/** The digest of the spec the branch was started for; empty when it has to start over. */
const BUILT_SPEC = 'build-spec';
/** Why the spine refused the last build; the builder gets it as `last-problem.md`. */
const BUILD_PROBLEM = 'build-problem.md';

const intake: Step = async (ctx) => {
  const out = await ctx.agent('intake', await issueInputs(ctx), 'decision', 'intake.md');
  await checked(ctx, () => {
    checkIntake(out.text, out.word);
  });
  if (out.word === 'accept') return { type: 'intake.accepted' };
  return { type: out.word === 'reject' ? 'intake.rejected' : 'intake.needs-info' };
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
  const out = await ctx.agent('spec-writer', inputs, 'title', 'spec.md');
  await checked(ctx, async () => {
    checkSpec(out.text, guess);
    const tests = specTests(out.text);
    const project = tests.length > 0 ? await ctx.basePaths() : [];
    if (tests.some(({ path }) => clashes(path, project))) {
      throw new StageOutputError(`the agent's spec.md has a property test that already exists`);
    }
  });
  return { type: 'spec.written' };
};

async function reviewInputs(
  ctx: StageContext,
  round: number,
  withRefute = true,
): Promise<Record<string, string>> {
  const inputs: Record<string, string> = {};
  const names = REVIEW_LENSES.map((lens) => `review-${lens}.md`);
  for (const name of withRefute ? [...names, 'refute.md'] : names) {
    const text = await ctx.read(`round-${String(round)}/${name}`);
    if (text !== undefined) inputs[`review/${name}`] = text;
  }
  return inputs;
}

/** A new approved spec starts the branch over: the base, then the spec's property tests. */
async function startBranch(ctx: StageContext, spec: string): Promise<readonly ProjectFile[]> {
  const tests = specTests(spec);
  const digest = digestOf(spec);
  if ((await ctx.read(BUILT_SPEC))?.trim() !== digest) {
    await ctx.resetToBase();
    if (tests.length > 0) await ctx.commit(tests, 'add the approved property tests');
    await ctx.write(BUILD_PROBLEM, '');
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
    if (!(await ctx.containsBase()))
      throw new StageOutputError('the branch no longer holds its base');
  };
  await checked(ctx, commit, BUILD_PROBLEM);
  return { type: 'build.done' };
};

/** The commit the gate passed; review and risk must see exactly it (no change after the gate). */
const GATE_HEAD = 'gate-head';

async function expectGateHead(ctx: StageContext): Promise<void> {
  const passed = (await ctx.read(GATE_HEAD))?.trim();
  const now = await ctx.state();
  if (passed === undefined || now.head !== passed || !now.onBranch) {
    throw new StageOutputError('the branch changed after the gate passed');
  }
}

const gate: Step = async (ctx) => {
  const before = await ctx.head();
  const result = await ctx.runGate();
  await ctx.write('gate.log', result.log);
  const after = await ctx.state();
  if (after.head !== before || !after.onBranch) {
    throw new StageOutputError('the checks changed the branch');
  }
  if (!result.passed) {
    const failures = sinceBuildStart(ctx.job).filter((event) => event === 'gate.failed').length;
    if (failures + 1 >= MAX_GATE_FAILURES) {
      throw new StageOutputError(`the gate failed ${String(MAX_GATE_FAILURES)} times in a row`);
    }
    return { type: 'gate.failed' };
  }
  const ruled = ruleBand(await ctx.changedPaths(), ctx.base.rules);
  const { added, deleted } = await ctx.additions();
  const hatches = escapeHatches(added, deleted).map((name) => `escape hatch ${name}`);
  const band = hatches.length > 0 ? 'high' : ruled.band;
  const reasons = [...ruled.reasons, ...hatches];
  const why = reasons.length === 0 ? 'no rule matched' : reasons.join(', ');
  await ctx.write('rule-band.md', `BAND: ${band}\n\nRules: ${why}\n`);
  await ctx.write(GATE_HEAD, `${before}\n`);
  return { type: 'gate.passed', band };
};

/** Lenses by the rule band (brief §3.12): low → code, tests; medium adds security; high all. */
export function lensesFor(band: RiskBand | null): readonly ReviewLens[] {
  if (band === 'high') return REVIEW_LENSES;
  return band === 'medium' ? ['code', 'tests', 'security'] : ['code', 'tests'];
}

const review: Step = async (ctx) => {
  await expectGateHead(ctx);
  const round = `round-${String(ctx.job.reviewRound)}`;
  const inputs = {
    'spec.md': await approvedSpec((name) => ctx.read(name)),
    'build.md': await need(ctx, 'build.md'),
    'changes.diff': await ctx.diff(),
  };
  const verdicts: string[] = [];
  for (const lens of lensesFor(ctx.job.ruleBand)) {
    const out = await ctx.agent(
      `reviewer-${lens}`,
      inputs,
      'verdict',
      `${round}/review-${lens}.md`,
    );
    verdicts.push(out.word);
  }
  if (verdicts.every((word) => word === 'PASS')) return { type: 'review.passed' };
  // Never the round's earlier refute.md: after a resume the refuter would read its own answer.
  const refuteInputs = {
    'spec.md': inputs['spec.md'],
    'changes.diff': inputs['changes.diff'],
    ...(await reviewInputs(ctx, ctx.job.reviewRound, false)),
  };
  const out = await ctx.agent('refuter', refuteInputs, 'verdict', `${round}/refute.md`);
  return { type: out.word === 'PASS' ? 'review.passed' : 'review.changes' };
};

const risk: Step = async (ctx) => {
  await expectGateHead(ctx);
  const inputs = {
    'spec.md': await approvedSpec((name) => ctx.read(name)),
    'build.md': await need(ctx, 'build.md'),
    'rule-band.md': await need(ctx, 'rule-band.md'),
    'changes.diff': await ctx.diff(),
  };
  const out = await ctx.agent('risk-assessor', inputs, 'band', 'risk.md');
  // The assessor may only raise the band the rules set (ADR-0044).
  return { type: 'risk.assessed', band: higherBand(ctx.job.ruleBand, out.word as RiskBand) };
};

export const STEPS: Readonly<Record<StepStage, Step>> = { intake, spec, build, gate, review, risk };

export function isStepStage(stage: Stage): stage is StepStage {
  return Object.hasOwn(STEPS, stage);
}
