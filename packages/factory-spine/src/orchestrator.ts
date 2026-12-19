import { agentDefinition, type AgentName } from 'factory-pack';

import type { Clock } from '#spine/clock.ts';
import {
  ConfigInvalidError,
  GateAbortedError,
  GitError,
  RunnerAbortedError,
  RunnerError,
  StageOutputError,
} from '#spine/errors.ts';
import { parseFactoryConfig, type FactoryConfig } from '#spine/factory-config.ts';
import type { GateRunner } from '#spine/gate.ts';
import { loadBase, promptFile, snapshotBase, type JobBase } from '#spine/job-base.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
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
}

const DEFAULT_GATE_TIMEOUT_MS = 30 * 60 * 1000;
/** Kept under the stage output limit, so a reviewer's input is never larger than its output may be. */
const MAX_DIFF_CHARS = 200 * 1024;

/**
 * Runs a job's stages in code (ADR-0042): picks the stage's step, runs its agent or the
 * gate, checks the output and sends the event. Stops when the job waits for a person,
 * needs one, ends, or reaches `pr` (slice 4.5). A stopped run leaves the job where it was.
 */
export class Orchestrator {
  readonly #deps: OrchestratorDeps;

  constructor(deps: OrchestratorDeps) {
    this.#deps = deps;
  }

  /**
   * The config a run would use, writing nothing: the job's base copy once it has one,
   * otherwise the committed config of the project's current commit.
   */
  async preview(id: string): Promise<FactoryConfig> {
    const { folder, trees } = this.#deps;
    if ((await folder.read(id, 'base/sha')) !== undefined)
      return (await loadBase(folder, id)).config;
    const text = await trees.readAtBase(await trees.projectHead(), '.factory/config.json');
    if (text === undefined)
      throw new ConfigInvalidError('the project has no committed .factory/config.json');
    return parseFactoryConfig(text);
  }

  /** Removes the worktree of a finished (done or rejected) job; the branch stays. */
  async cleanUp(job: Job): Promise<void> {
    if (job.status === 'done' || job.status === 'rejected') await this.#deps.trees.remove(job.id);
  }

  async run(id: string, signal: AbortSignal): Promise<Job> {
    const { folder, spine } = this.#deps;
    return folder.locked(id, 'run.lock', async () => {
      let job = await spine.get(id);
      if (job.status !== 'active') {
        await this.cleanUp(job);
        return job;
      }
      await snapshotBase(folder, this.#deps.trees, id);
      const base = await loadBase(folder, id);
      const tree = await this.#deps.trees.ensure(id, base.sha);
      while (job.status === 'active' && isStepStage(job.stage)) {
        const event = await this.#step(job, base, tree, signal);
        // A Ctrl+C can end claude or the checks before the stop reaches them as an abort.
        if (signal.aborted) throw new RunnerAbortedError('the run was stopped');
        job = await spine.send(id, event);
      }
      if (job.status === 'active' && job.stage === 'pr') {
        this.#deps.report(
          `${id} pr: the pull request stage arrives in slice 4.5; the job waits here`,
        );
      }
      await this.cleanUp(job);
      return job;
    });
  }

  /** One stage; a failed agent, gate or output becomes `stage.failed`, a stop is rethrown. */
  async #step(job: Job, base: JobBase, tree: Worktree, signal: AbortSignal): Promise<FactoryEvent> {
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

  #context(job: Job, base: JobBase, tree: Worktree, signal: AbortSignal): StageContext {
    const { folder, trees, gate } = this.#deps;
    return {
      job,
      base,
      agent: (name, inputs, expect, saveAs) =>
        this.#agent({ job, base, tree, signal }, name, inputs, { expect, saveAs }),
      read: (name) => folder.read(job.id, name),
      write: async (name, text) => {
        await folder.write(job.id, name, text);
      },
      runGate: () =>
        gate.run(
          {
            checksFile: base.checksFile,
            cwd: tree.path,
            baseSha: base.sha,
            timeoutMs: this.#deps.gateTimeoutMs ?? DEFAULT_GATE_TIMEOUT_MS,
          },
          signal,
        ),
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
    await this.#record(job, name, stage, result);
    this.#deps.report(
      `${job.id} ${job.stage}: ${name} ${result.subtype}, ${String(result.numTurns)} turns, $${result.estimatedCostUsd.toFixed(2)}`,
    );
    if (result.isError) throw new StageOutputError(`the ${name} run ended with ${result.subtype}`);
    await this.#checkTree(name, tree, before.head);
    const definition = agentDefinition(name);
    const out = await readOutput(tree.path, definition.output, output.expect);
    await this.#deps.folder.write(job.id, output.saveAs, out.text);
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
      systemPromptFile: await promptFile(this.#deps.folder, job.id, name),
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
