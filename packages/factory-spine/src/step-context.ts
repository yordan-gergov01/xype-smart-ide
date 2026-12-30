import { AGENT_NAMES, type AgentName, type ReviewLens } from 'factory-pack';

import { DocumentRefusedError, StageOutputError } from '#spine/errors.ts';
import type { CodeHost } from '#spine/code-host.ts';
import type { ChangedLines } from '#spine/escape-hatches.ts';
import type { BrowserResult } from '#spine/browser-checker.ts';
import type { ProgramStep } from '#spine/browser-checks.ts';
import type { GateResult } from '#spine/gate.ts';
import type { ProjectCode } from '#spine/import-graph.ts';
import type { JobBase } from '#spine/job-base.ts';
import type { ReviewWord } from '#spine/job-observer.ts';
import type { Job, RiskBand, Stage } from '#spine/job.ts';
import { OWNER_NOTES } from '#spine/owner-decisions.ts';
import type { PrivateFolder } from '#spine/public-text.ts';
import type { LensTally } from '#spine/review-docs.ts';
import type { FirstLine, StageOutput } from '#spine/stage-io.ts';
import type { FactoryEvent } from '#spine/transitions.ts';
import type { CommitRules, FileRange } from '#spine/work-commit.ts';
import type { TreeState } from '#spine/worktrees.ts';

export interface BrowseAt {
  readonly address: string;
  readonly signedIn: boolean;
}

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
  /** One line for the person watching; never an agent's text. */
  report(line: string): void;
  read(name: string): Promise<string | undefined>;
  write(name: string, text: string): Promise<void>;
  /** Tells the hub, when there is one, how a lens judged this round. */
  reviewed(lens: ReviewLens, verdict: ReviewWord): Promise<void>;
  /** The same for what became of the round's findings, once nothing can change it. */
  settled(tallies: readonly LensTally[]): Promise<void>;
  /** The same for a document whose form was checked. */
  answered(agent: AgentName, accepted: boolean): Promise<void>;
  /** The project's checks, and its deep checks from the medium band on. */
  runGate(band: RiskBand): Promise<GateResult>;
  /**
   * Takes the steps in a new browser that reaches only `address`, one the job's base commit
   * names. `signedIn` signs the test account in first; no step ever sees it.
   */
  browse(steps: readonly ProgramStep[], at: BrowseAt): Promise<BrowserResult>;
  /** Paths the job's branch changed since the base, or that changed between two commits. */
  changedPaths(from?: string, to?: string): Promise<string[]>;
  head(): Promise<string>;
  state(): Promise<TreeState>;
  /** The branch's diff against the base, size-capped, for agents that cannot run git. */
  diff(): Promise<string>;
  /** The lines the branch adds and takes out since the base, and the files it deletes. */
  additions(): Promise<ChangedLines>;
  /**
   * Puts the branch and the worktree to a commit of the job. With `ignored`, files git ignores
   * go too, except installed dependencies: a build's output can hold the code it was made from.
   */
  resetTo(sha: string, also?: { readonly ignored: boolean }): Promise<void>;
  /** Commits the worktree under these rules; false when nothing changed. */
  commit(about: string, rules?: CommitRules<FileRange>): Promise<boolean>;
  /** The files of `head` as one commit on the base, which moves no branch. */
  squash(head: string, message: string): Promise<string>;
  /** The project folder, whose repository holds every commit of the job. */
  readonly repository: string;
  /** Where the work is published: the place the person agreed to before the run. */
  readonly host: CodeHost;
  /** Folders whose names must not become public. */
  readonly privateFolders: readonly PrivateFolder[];
  /** Fails when anything outside the job changed since the step began, before it can matter. */
  expectUntouched(): Promise<void>;
  readonly signal: AbortSignal;
  /** The code of the base commit for the reach; undefined when it could not be read. */
  baseCode(): Promise<ProjectCode | undefined>;
  /** Every file of the base commit. */
  basePaths(): Promise<readonly string[]>;
  /** The branch still contains the base commit. */
  containsBase(): Promise<boolean>;
}

export type StepStage = Exclude<Stage, 'spec-approval' | 'merge'>;
export type Step = (ctx: StageContext) => Promise<FactoryEvent>;

export async function need(ctx: StageContext, name: string): Promise<string> {
  const text = await ctx.read(name);
  if (text === undefined) throw new StageOutputError(`the job has no ${name}`);
  return text;
}

const NO_ISSUE = '(No issue text: this job was created by hand.)\n';

/** The issue and, where there are any, the person's notes. */
export async function issueInputs(ctx: StageContext): Promise<Record<string, string>> {
  const inputs: Record<string, string> = { 'issue.md': (await ctx.read('issue.md')) ?? NO_ISSUE };
  const notes = (await ctx.read(OWNER_NOTES)) ?? '';
  if (notes !== '') inputs[OWNER_NOTES] = notes;
  return inputs;
}

/** The digest of the spec the branch was started for; empty when it has to start over. */
export const BUILT_SPEC = 'build-spec';
/** Why the spine refused the last build; the builder gets it as `last-problem.md`. */
export const BUILD_PROBLEM = 'build-problem.md';
/** What the test writer says about its tests, for the builder and the reviewers. */
export const TESTS_DOC = 'tests.md';
/** Why the builder refused the tests; the test writer answers it. */
export const DISPUTE = 'dispute.md';
/** The findings the next build must answer; empty when only the tests were found wanting. */
export const OPEN_FINDINGS = 'open-findings';

/** The input that tells an agent why the spine refused its last answer. */
export const LAST_PROBLEM = 'last-problem.md';

/** The input with that answer, when it could be read. */
const LAST_ANSWER = 'last-answer.md';

/** Runs a check of the agent's work and keeps its complaint for the agent's next try. */
export async function checked(
  ctx: StageContext,
  check: () => Promise<void>,
  problemFile: string,
): Promise<void> {
  try {
    await check();
  } catch (error) {
    if (error instanceof StageOutputError) await ctx.write(problemFile, `${error.message}\n`);
    throw error;
  }
  await ctx.write(problemFile, '');
}

export interface DocumentRun {
  readonly agent: AgentName;
  readonly inputs: Readonly<Record<string, string>>;
  readonly expect: FirstLine;
  readonly saveAs: string;
}

/** Where the reason for an agent's refused document is kept. */
const problemFile = (agent: AgentName): string => `problem-${agent}.md`;
/** Where the refused document itself is kept, so a finding in it is not lost. */
const refusedFile = (agent: AgentName): string => `refused-${agent}.md`;

/**
 * Runs an agent whose work is one document and checks it. A document of the wrong form is
 * asked for once more, with the reason and the refused text, so the agent corrects the form and
 * does not judge anew. Failing the stage would pay for all its agents again.
 */
export async function document<T>(
  ctx: StageContext,
  { agent, inputs, expect, saveAs }: DocumentRun,
  check: (out: StageOutput) => T | Promise<T>,
): Promise<T> {
  const file = problemFile(agent);
  const attempt = async (): Promise<T> => {
    const problem = (await ctx.read(file)) ?? '';
    const refused = (await ctx.read(refusedFile(agent))) ?? '';
    const given = {
      ...inputs,
      ...(problem === '' ? {} : { [LAST_PROBLEM]: problem }),
      ...(problem === '' || refused === '' ? {} : { [LAST_ANSWER]: refused }),
    };
    let value: { readonly of: T } | undefined;
    await checked(
      ctx,
      async () => {
        const out = await ctx.agent(agent, given, expect, saveAs);
        await ctx.write(refusedFile(agent), out.text);
        value = { of: await check(out) };
        await ctx.write(refusedFile(agent), '');
      },
      file,
    );
    if (value === undefined) throw new TypeError('the check did not run');
    await ctx.answered(agent, true);
    return value.of;
  };
  const told = async (): Promise<T> => {
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof DocumentRefusedError) await ctx.answered(agent, false);
      throw error;
    }
  };
  try {
    return await told();
  } catch (error) {
    if (!(error instanceof DocumentRefusedError)) throw error;
    if (error.text !== undefined) await ctx.write(refusedFile(agent), error.text);
    ctx.report(`${error.message}; asking the ${agent} once more`);
    return told();
  }
}

/** Forgets an agent's refused document, but not why it was refused. */
export async function forgetAnswer(ctx: StageContext, agent: AgentName): Promise<void> {
  await empty(ctx, refusedFile(agent));
}

/** Forgets every agent's refused document. */
export async function forgetProblems(ctx: StageContext): Promise<void> {
  for (const agent of AGENT_NAMES) {
    await empty(ctx, problemFile(agent));
    await empty(ctx, refusedFile(agent));
  }
}

/** Empties a job file that exists. */
export async function empty(ctx: StageContext, name: string): Promise<void> {
  if (((await ctx.read(name)) ?? '') !== '') await ctx.write(name, '');
}

/** The changed files a person reads first, and why; the spine writes it at the gate. */
export const READ_FIRST = 'read-first.md';

/** The commit the gate passed; review and risk must see exactly it (no change after the gate). */
export const GATE_HEAD = 'gate-head';

/** The commit the gate passed, which is still the branch's. */
export async function expectGateHead(ctx: StageContext): Promise<string> {
  const passed = (await ctx.read(GATE_HEAD))?.trim();
  const now = await ctx.state();
  if (passed === undefined || now.head !== passed || !now.onBranch) {
    throw new StageOutputError('the branch changed after the gate passed');
  }
  return passed;
}
