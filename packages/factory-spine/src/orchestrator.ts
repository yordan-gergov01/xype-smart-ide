import { agentDefinition, type AgentName } from 'factory-pack';

import type { Clock } from '#spine/clock.ts';
import {
  ConfigInvalidError,
  GateAbortedError,
  GitError,
  IntegrityHoldError,
  RunnerAbortedError,
  RunnerError,
  StageOutputError,
} from '#spine/errors.ts';
import { parseFactoryConfig, type FactoryConfig } from '#spine/factory-config.ts';
import type { GateRunner } from '#spine/gate.ts';
import {
  changedNames,
  gitConfigDigest,
  takeSnapshot,
  type IntegrityScope,
  type IntegritySnapshot,
} from '#spine/integrity.ts';
import { loadBase, promptFile, snapshotBase, type JobBase } from '#spine/job-base.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job, Stage } from '#spine/job.ts';
import { needsAnswers } from '#spine/owner-decisions.ts';
import type { ClaudeRunner, StageResult, StageRun } from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import {
  clearExchange,
  prepareExchange,
  readOutput,
  type FirstLine,
  type StageOutput,
} from '#spine/stage-io.ts';
import { isStepStage, STEPS, type StageContext } from '#spine/stage-steps.ts';
import type { FactoryEvent } from '#spine/transitions.ts';
import type { Worktree, Worktrees } from '#spine/worktrees.ts';

export interface OrchestratorDeps {
  readonly spine: Spine;
  readonly folder: JobFolder;
  readonly trees: Worktrees;
  readonly runner: ClaudeRunner;
  readonly gate: GateRunner;
  readonly clock: Clock;
  /** One line of progress for the person watching: metadata only, never agent text. */
  readonly report: (line: string) => void;
  readonly gateTimeoutMs?: number;
  /** More files or folders the integrity check watches (the pack's hooks, user settings). */
  readonly watch?: ReadonlyMap<string, string>;
  /** A stage this run stops before (real runs stop before build until slice 4.3). */
  readonly stopBefore?: Stage;
}

const DEFAULT_GATE_TIMEOUT_MS = 30 * 60 * 1000;
const JOB_FILE: ReadonlySet<string> = new Set(['job.json']);
/** Written when the integrity check fails; `run` refuses while it exists. */
const HOLD_FILE = 'integrity-hold.txt';
/** Kept under the stage output limit, so a reviewer's input is never larger than its output may be. */
const MAX_DIFF_CHARS = 200 * 1024;

/**
 * Runs a job's stages in code (ADR-0042): picks the stage's step, runs its agent or the
 * gate, checks the output and sends the event. Stops when the job waits for a person,
 * needs one, ends, or reaches `pr` (slice 4.5). A stopped run leaves the job where it was.
 */
export class Orchestrator {
  readonly #deps: OrchestratorDeps;
  /** Job-folder names the current step wrote. */
  #written = new Set<string>();
  /** The shared git config and worktree link digest at the start of the step. */
  #gitConfig = '';
  /** The snapshot after the previous step of this run. */
  #lastAfter: IntegritySnapshot | undefined;

  constructor(deps: OrchestratorDeps) {
    this.#deps = deps;
  }

  /**
   * The base and config a run would use, writing nothing: the job's base copy once it has
   * one, otherwise the project's current commit and its committed config. Pass the `sha`
   * to `run`, so the job starts from what the person saw.
   */
  async preview(id?: string): Promise<{ readonly sha: string; readonly config: FactoryConfig }> {
    const { folder, trees } = this.#deps;
    if (id !== undefined && (await folder.read(id, 'base/sha')) !== undefined) {
      const base = await loadBase(folder, id);
      return { sha: base.sha, config: base.config };
    }
    const sha = await trees.projectHead();
    const text = await trees.readAtBase(sha, '.factory/config.json');
    if (text === undefined)
      throw new ConfigInvalidError('the project has no committed .factory/config.json');
    return { sha, config: parseFactoryConfig(text) };
  }

  /** Removes the worktree of a finished (done or rejected) job; the branch stays. */
  async cleanUp(job: Job): Promise<void> {
    if (job.status === 'done' || job.status === 'rejected') await this.#deps.trees.remove(job.id);
  }

  /** Runs the job; a new job starts from `baseSha` when given (the previewed commit). */
  async run(id: string, signal: AbortSignal, baseSha?: string): Promise<Job> {
    const { folder, spine } = this.#deps;
    return folder.locked(id, 'run.lock', async () => {
      let job = await spine.get(id);
      if (job.status !== 'active') {
        await this.cleanUp(job);
        return job;
      }
      const held = await folder.read(id, HOLD_FILE);
      if (held !== undefined) {
        throw new IntegrityHoldError(
          `${id}: an earlier step changed ${held.trim()}. Inspect and undo that, then delete ` +
            `.factory/jobs/${id}/${HOLD_FILE} to run on, or cancel the job.`,
        );
      }
      await snapshotBase(folder, this.#deps.trees, id, baseSha);
      const base = await loadBase(folder, id);
      const tree = await this.#deps.trees.ensure(id, base.sha);
      this.#lastAfter = undefined;
      while (this.#runnable(job)) {
        const event = await this.#step(job, base, tree, signal);
        // A Ctrl+C can end claude or the checks before the stop reaches them as an abort.
        if (signal.aborted) throw new RunnerAbortedError('the run was stopped');
        job = await spine.send(id, event);
      }
      this.#reportStop(job);
      await this.cleanUp(job);
      return job;
    });
  }

  #runnable(job: Job): boolean {
    return job.status === 'active' && isStepStage(job.stage) && job.stage !== this.#deps.stopBefore;
  }

  #reportStop(job: Job): void {
    if (job.stage === 'spec-approval') {
      this.#deps.report(`${job.id}: the spec waits; approve-spec ${job.id} shows it and asks`);
    } else if (needsAnswers(job)) {
      this.#deps.report(
        `${job.id}: intake has questions; resume ${job.id} shows them and takes your answers`,
      );
    }
    if (job.status !== 'active') return;
    if (job.stage === 'pr') {
      this.#deps.report(
        `${job.id} pr: the pull request stage arrives in slice 4.5; the job waits here`,
      );
    } else if (job.stage === this.#deps.stopBefore) {
      this.#deps.report(
        `${job.id} ${job.stage}: real runs stop here until slice 4.3; the job waits`,
      );
    }
  }

  /**
   * One stage inside the integrity check: a change outside the job's worktree and branch
   * (git hooks or config, other refs, job folders beyond what the spine wrote, the watched
   * files) during the step, or since the previous step of this run (a process a stage left
   * behind), fails the stage.
   */
  async #step(job: Job, base: JobBase, tree: Worktree, signal: AbortSignal): Promise<FactoryEvent> {
    const scope = {
      root: this.#deps.trees.root,
      jobId: job.id,
      worktree: tree.path,
      ownBranch: `refs/heads/${tree.branch}`,
      extra: this.#deps.watch ?? new Map<string, string>(),
    };
    const before = await takeSnapshot(scope);
    // Between steps the spine itself only rewrote the job file (the event it sent).
    const between =
      this.#lastAfter === undefined ? [] : changedNames(this.#lastAfter, before, job.id, JOB_FILE);
    this.#written = new Set();
    this.#gitConfig = await gitConfigDigest(scope.root, tree.path);
    let event: FactoryEvent;
    try {
      event = await this.#runStep(job, base, tree, signal);
    } catch (error) {
      // A stopped run still compares, so a change made before Ctrl+C is held, not adopted.
      await this.#compare(job, scope, before, between);
      throw error;
    }
    return (await this.#compare(job, scope, before, between)) ? event : { type: 'stage.failed' };
  }

  /** True when nothing changed outside the job; otherwise writes the hold file. */
  async #compare(
    job: Job,
    scope: IntegrityScope,
    before: IntegritySnapshot,
    between: readonly string[],
  ): Promise<boolean> {
    const after = await takeSnapshot(scope);
    this.#lastAfter = after;
    const changed = [...between, ...changedNames(before, after, job.id, this.#written)];
    if (changed.length === 0) return true;
    const names = [...new Set(changed)].join(', ');
    // Kept on disk: the next run refuses until a person has looked (see the runbook).
    await this.#deps.folder.write(job.id, HOLD_FILE, `${names}\n`);
    this.#deps.report(`${job.id} ${job.stage}: failed: changed outside the job: ${names}`);
    return false;
  }

  /** The step itself; a failed agent, gate or output becomes `stage.failed`, a stop is rethrown. */
  async #runStep(
    job: Job,
    base: JobBase,
    tree: Worktree,
    signal: AbortSignal,
  ): Promise<FactoryEvent> {
    if (!isStepStage(job.stage)) throw new StageOutputError(`no step for ${job.stage}`);
    try {
      return await STEPS[job.stage](this.#context(job, base, tree, signal));
    } catch (error) {
      if (signal.aborted) throw new RunnerAbortedError('the run was stopped');
      if (error instanceof RunnerAbortedError || error instanceof GateAbortedError) throw error;
      if (error instanceof StageOutputError || error instanceof RunnerError) {
        this.#deps.report(`${job.id} ${job.stage}: failed: ${error.message}`);
        return { type: 'stage.failed' };
      }
      throw error;
    } finally {
      await clearExchange(tree.path);
    }
  }

  /**
   * Right after an agent or the checks, before any spine git call: the shared git config
   * and the worktree's link are unchanged, so a planted filter or link never runs or
   * misleads the spine's own git.
   */
  async #assertGitConfig(tree: Worktree): Promise<void> {
    if ((await gitConfigDigest(this.#deps.trees.root, tree.path)) !== this.#gitConfig) {
      throw new StageOutputError('the git config or the worktree link changed');
    }
  }

  /** Writes a job-folder file and notes it, so the integrity check expects the change. */
  async #write(id: string, name: string, text: string): Promise<string> {
    this.#written.add(name);
    return this.#deps.folder.write(id, name, text);
  }

  #context(job: Job, base: JobBase, tree: Worktree, signal: AbortSignal): StageContext {
    const { folder, trees, gate } = this.#deps;
    return {
      job,
      base,
      agent: (name, inputs, expect, saveAs) =>
        this.#agent({ job, base, tree, signal }, name, inputs, { expect, saveAs }),
      read: (name) => folder.read(job.id, name),
      write: async (name, text) => {
        await this.#write(job.id, name, text);
      },
      runGate: async () => {
        const run = {
          checksFile: base.checksFile,
          cwd: tree.path,
          baseSha: base.sha,
          timeoutMs: this.#deps.gateTimeoutMs ?? DEFAULT_GATE_TIMEOUT_MS,
        };
        const result = await gate.run(run, signal);
        await this.#assertGitConfig(tree);
        return result;
      },
      changedPaths: () => trees.changedPaths(tree, base.sha),
      head: () => trees.head(tree),
      state: () => trees.state(tree),
      diff: () =>
        trees.diff(tree, base.sha, MAX_DIFF_CHARS).catch((error: unknown) => {
          if (error instanceof GitError) throw new StageOutputError('the diff could not be made');
          throw error;
        }),
      resetTree: () => trees.resetToHead(tree),
      containsBase: () => trees.containsBase(tree, base.sha),
    };
  }

  async #agent(
    at: { job: Job; base: JobBase; tree: Worktree; signal: AbortSignal },
    name: AgentName,
    inputs: Readonly<Record<string, string>>,
    output: { expect: FirstLine; saveAs: string },
  ): Promise<StageOutput> {
    const { job, tree, signal } = at;
    const stage = await this.#stageRun(at, name);
    await prepareExchange(tree.path, inputs);
    this.#deps.report(
      `${job.id} ${job.stage}: ${name} (${stage.model}, at most ${String(stage.maxTurns)} turns, $${stage.maxBudgetUsd.toFixed(2)})`,
    );
    const before = await this.#deps.trees.state(tree);
    const result = await this.#deps.runner.run(stage, signal);
    await this.#assertGitConfig(tree);
    await this.#record(job, name, stage, result);
    this.#deps.report(
      `${job.id} ${job.stage}: ${name} ${result.subtype}, ${String(result.numTurns)} turns, $${result.estimatedCostUsd.toFixed(2)}`,
    );
    if (result.isError) throw new StageOutputError(`the ${name} run ended with ${result.subtype}`);
    await this.#checkTree(name, tree, before.head);
    const definition = agentDefinition(name);
    const out = await readOutput(tree.path, definition.output, output.expect);
    await this.#write(job.id, output.saveAs, out.text);
    return out;
  }

  /**
   * After any agent: the worktree is on the job's branch with nothing uncommitted; only
   * the builder may have moved HEAD. Catches a read-only agent that edited or committed.
   */
  async #checkTree(name: AgentName, tree: Worktree, headBefore: string): Promise<void> {
    const after = await this.#deps.trees.state(tree);
    if (!after.onBranch || !after.clean) {
      throw new StageOutputError(`the ${name} agent left the worktree off its branch or unclean`);
    }
    if (name !== 'builder' && after.head !== headBefore) {
      throw new StageOutputError(`the ${name} agent changed the branch`);
    }
  }

  async #stageRun(
    at: { job: Job; base: JobBase; tree: Worktree },
    name: AgentName,
  ): Promise<StageRun> {
    const { job, base, tree } = at;
    const definition = agentDefinition(name);
    const limits = base.config.stages[definition.stage];
    const strong = definition.stage === 'review' && job.ruleBand === 'high';
    return {
      prompt:
        `You are the ${name} agent of the XYPE factory for ${job.id}. Follow the appended ` +
        `system prompt. Your inputs are in .xype-in/; write .xype-out/${definition.output}.`,
      systemPromptFile: await promptFile(this.#deps.folder, job.id, name).then((path) => {
        this.#written.add(`prompts/${name}.md`);
        return path;
      }),
      model: strong ? (limits.modelHighRisk ?? limits.model) : limits.model,
      permissionMode: definition.permissionMode,
      allowedTools: definition.allowedTools,
      disallowedTools: definition.disallowedTools,
      maxTurns: limits.maxTurns,
      maxBudgetUsd: limits.maxBudgetUsd,
      cwd: tree.path,
    };
  }

  /** One metadata line per agent run (ids, counts, cost); never text (brief §5). */
  async #record(job: Job, name: AgentName, stage: StageRun, result: StageResult): Promise<void> {
    const line = {
      at: this.#deps.clock.now().toISOString(),
      stage: job.stage,
      agent: name,
      model: stage.model,
      sessionId: result.sessionId,
      subtype: result.subtype,
      isError: result.isError,
      turns: result.numTurns,
      durationMs: result.durationMs,
      costUsd: result.estimatedCostUsd,
    };
    await this.#deps.folder.append(job.id, 'runs.jsonl', JSON.stringify(line));
  }
}
