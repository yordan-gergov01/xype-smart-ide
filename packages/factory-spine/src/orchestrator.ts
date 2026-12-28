import { homedir, tmpdir } from 'node:os';

import { agentDefinition, type AgentName } from 'factory-pack';

import type { BrowserChecker } from '#spine/browser-checker.ts';
import type { CodeHost } from '#spine/code-host.ts';
import { refuseAfterTrial } from '#spine/checks-trial.ts';
import type { Clock } from '#spine/clock.ts';
import {
  checkCutOffSteps,
  holdJobs,
  integrityScope,
  refuseHeld,
  type IntegrityDeps,
} from '#spine/cut-off-steps.ts';
import {
  DocumentRefusedError,
  FactoryError,
  GateAbortedError,
  GitError,
  RunnerAbortedError,
  RunnerError,
  StageOutputError,
  UnsafePathError,
} from '#spine/errors.ts';
import { limitsFor, parseFactoryConfig, type FactoryConfig } from '#spine/factory-config.ts';
import { DEFAULT_GATE_TIMEOUT_MS, type GateResult, type GateRunner } from '#spine/gate.ts';
import {
  changedNames,
  gitConfigDigest,
  takeSnapshot,
  type IntegrityScope,
  type IntegritySnapshot,
} from '#spine/integrity.ts';
import {
  committedOverlay,
  loadBase,
  promptText,
  snapshotBase,
  type JobBase,
} from '#spine/job-base.ts';
import { serializeJob } from '#spine/job-file.ts';
import { leaksInJson } from '#spine/leaks.ts';
import type { Job, RiskBand } from '#spine/job.ts';
import { browseWith } from '#spine/browse.ts';
import { assertNothingRuns, digestOf } from '#spine/owner-decisions.ts';
import { checkPreview, type PreviewRecord } from '#spine/preview-check.ts';
import { docsList, PROJECT_DOCS } from '#spine/project-docs.ts';
import type { PrivateFolder } from '#spine/public-text.ts';
import { runFailure, type ClaudeRunner, type StageResult, type StageRun } from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import { stopNote } from '#spine/stop-notes.ts';
import type { TestAccountStore } from '#spine/test-account.ts';
import {
  clearExchange,
  prepareExchange,
  readOutput,
  type FirstLine,
  type StageOutput,
} from '#spine/stage-io.ts';
import { withChoices, type ModelChoices } from '#spine/model-choice.ts';
import { StepRecord } from '#spine/step-record.ts';
import { isStepStage, STEPS } from '#spine/stage-steps.ts';
import type { StageContext } from '#spine/step-context.ts';
import type { Worktree } from '#spine/worktrees.ts';

export interface OrchestratorDeps extends IntegrityDeps {
  readonly spine: Spine;
  readonly runner: ClaudeRunner;
  readonly gate: GateRunner;
  readonly browser: BrowserChecker;
  readonly accounts: TestAccountStore;
  readonly clock: Clock;
  /** Where the work is published: the place the person was shown. */
  readonly host: CodeHost;
  readonly gateTimeoutMs?: number;
  /** The person's models, read once: the run uses what the plan showed. */
  readonly models?: ModelChoices;
}

/** One metadata line per agent run. */
export const RUNS_FILE = 'runs.jsonl';
/** Kept under the stage output limit, so a reviewer's input is never larger than its output may be. */
const MAX_DIFF_CHARS = 200 * 1024;

const NOT_COMMITTED =
  'the work could not be committed: a nested repository, a link in the place of a test, or a ' +
  'file git cannot store is in the way';
const WRITES_FILES: ReadonlySet<AgentName> = new Set(['test-writer', 'builder']);

/** Turns a git or path error, which an agent's files can cause, into a failed stage. */
function failStage(reason: string): (error: unknown) => never {
  return (error) => {
    if (error instanceof GitError || error instanceof UnsafePathError) {
      throw new StageOutputError(reason);
    }
    throw error;
  };
}

const foldersOf = (worktree: string, project: string): readonly PrivateFolder[] => [
  [worktree, '.'],
  [project, '.'],
  [tmpdir(), '<tmp>'],
  [homedir(), '~'],
];

/** One step's job, with what all steps of a run share. */
interface At {
  readonly job: Job;
  readonly base: JobBase;
  readonly tree: Worktree;
  readonly signal: AbortSignal;
}
type Work<T> = (ctx: StageContext) => Promise<T>;

/**
 * Runs a job's stages in code (ADR-0042): picks the stage's step, runs its agent or the
 * gate, checks the output and sends the event. Stops when the job waits for a person,
 * needs one or ends. A stopped run leaves the job where it was.
 */
export class Orchestrator {
  readonly #deps: OrchestratorDeps;
  /** Job-folder names the current step wrote, with the digest of what it wrote. */
  #written = new Map<string, string>();
  /** The snapshot before the current step. */
  #before: IntegritySnapshot = new Map();
  /** The shared git config and worktree link digest at the start of the step. */
  #gitConfig = '';
  /** What `runs.jsonl` holds: only the spine's own lines. */
  #runs = '';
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
      return { sha: base.sha, config: this.#withModels(base.config) };
    }
    const sha = await trees.projectHead();
    const config = parseFactoryConfig((await committedOverlay(trees, sha)).config);
    return { sha, config: this.#withModels(config) };
  }

  #withModels(config: FactoryConfig): FactoryConfig {
    return withChoices(config, this.#deps.models ?? {});
  }

  /** Removes the worktree of a finished (done or rejected) job; the branch stays. */
  async cleanUp(job: Job): Promise<void> {
    if (job.status === 'done' || job.status === 'rejected') await this.#deps.trees.remove(job.id);
  }

  /** Runs the job; a new job starts from `baseSha` when given (the previewed commit). */
  async run(id: string, signal: AbortSignal, baseSha?: string): Promise<Job> {
    const { folder, spine } = this.#deps;
    return folder.locked(id, 'run.lock', async () => {
      // Another job's run would take this one's files for tampering, and the other way round.
      await assertNothingRuns(spine, folder, id);
      let job = await spine.get(id);
      if (job.status !== 'active') {
        await this.cleanUp(job);
        return job;
      }
      const at = await this.#open(id, signal, baseSha);
      while (job.status === 'active' && isStepStage(job.stage)) {
        const stage = STEPS[job.stage];
        const event = (await this.#step({ ...at, job }, stage)) ?? { type: 'stage.failed' };
        // A Ctrl+C can end claude or the checks before the stop reaches them as an abort.
        if (signal.aborted) throw new RunnerAbortedError('the run was stopped');
        job = await spine.send(id, event);
      }
      const note = stopNote(job);
      if (note !== undefined) this.#deps.report(note);
      await this.cleanUp(job);
      return job;
    });
  }

  /** Checks the pull request where it is deployed; the job stays at its merge (ADR-0056). */
  async checkPreview(id: string, signal: AbortSignal): Promise<PreviewRecord | undefined> {
    const { folder, spine } = this.#deps;
    return folder.locked(id, 'run.lock', async () => {
      await assertNothingRuns(spine, folder, id);
      const job = await spine.get(id);
      if (job.stage !== 'merge' || job.status !== 'waiting-human') {
        throw new FactoryError(`${id} has no pull request that waits`);
      }
      return this.#step({ ...(await this.#open(id, signal)), job }, checkPreview);
    });
  }

  /** What every step of a job needs, once nothing stands in the way of going on with it. */
  async #open(id: string, signal: AbortSignal, baseSha?: string): Promise<Omit<At, 'job'>> {
    const { folder, spine, trees, watch } = this.#deps;
    await refuseAfterTrial(trees, watch ?? new Map<string, string>());
    await checkCutOffSteps(this.#deps);
    await refuseHeld(folder, id, await spine.list());
    await snapshotBase(folder, trees, id, baseSha);
    const loaded = await loadBase(folder, id);
    const base = { ...loaded, config: this.#withModels(loaded.config) };
    const tree = await trees.ensure(id, base.sha);
    this.#lastAfter = undefined;
    this.#runs = (await folder.read(id, RUNS_FILE)) ?? '';
    return { base, tree, signal };
  }

  #record(id: string): StepRecord {
    return new StepRecord(this.#deps.trees.recordPath(id));
  }

  /**
   * One stage inside the integrity check: a change outside the job's worktree and branch
   * (git hooks or config, other refs, job folders beyond what the spine wrote, the watched
   * files) during the step, or since the previous step of this run (a process a stage left
   * behind), fails the stage, which returns undefined.
   */
  async #step<T>(at: At, work: Work<T>): Promise<T | undefined> {
    const { job, tree } = at;
    const scope = integrityScope(this.#deps, job.id);
    const before = await takeSnapshot(scope);
    // Between steps the spine itself only rewrote the job file (the event it sent).
    const sent = new Map([['job.json', digestOf(serializeJob(job))]]);
    const between =
      this.#lastAfter === undefined ? [] : changedNames(this.#lastAfter, before, job.id, sent);
    this.#written = new Map();
    this.#before = before;
    await this.#record(job.id).save(before, this.#written);
    this.#gitConfig = await gitConfigDigest(scope.root, tree.path);
    // A change that is already there stops the step before it can use or publish anything.
    if (between.length > 0) {
      await this.#compare(job, scope, before, between);
      return undefined;
    }
    let result: T | undefined;
    try {
      result = await this.#runStep(at, work);
    } catch (error) {
      // A stopped run still compares, so a change made before Ctrl+C is held, not adopted.
      await this.#compare(job, scope, before, between);
      throw error;
    }
    return (await this.#compare(job, scope, before, between)) ? result : undefined;
  }

  /** The comparison after the step, made early; `#compare` then holds what it found. */
  async #expectUntouched(id: string): Promise<void> {
    const now = await takeSnapshot(integrityScope(this.#deps, id));
    if (changedNames(this.#before, now, id, this.#written).length > 0) {
      throw new StageOutputError('something outside the job changed');
    }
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
    if (((await this.#deps.folder.read(job.id, RUNS_FILE)) ?? '') !== this.#runs) {
      changed.push(`jobs/${job.id}/${RUNS_FILE}`);
    }
    if (changed.length > 0) await holdJobs(this.#deps, { id: job.id, step: job.stage }, changed);
    await this.#record(job.id).clear();
    return changed.length === 0;
  }

  /** The step itself; undefined when its agent, gate or output failed. A stop is rethrown. */
  async #runStep<T>(at: At, work: Work<T>): Promise<T | undefined> {
    const { job, tree, signal } = at;
    try {
      return await work(this.#context(at));
    } catch (error) {
      if (signal.aborted) throw new RunnerAbortedError('the run was stopped');
      if (error instanceof RunnerAbortedError || error instanceof GateAbortedError) throw error;
      if (error instanceof StageOutputError || error instanceof RunnerError) {
        this.#deps.report(`${job.id} ${job.stage}: failed: ${error.message}`);
        return undefined;
      }
      // What an agent left can break git; a person then resumes or sends the spec back.
      if (error instanceof GitError || error instanceof UnsafePathError) {
        this.#deps.report(`${job.id} ${job.stage}: failed: git could not read the worktree`);
        return undefined;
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
    this.#written.set(name, digestOf(text));
    await this.#record(id).save(this.#before, this.#written);
    return this.#deps.folder.write(id, name, text);
  }

  #context(at: At): StageContext {
    const { job, base, tree, signal } = at;
    const { folder, trees } = this.#deps;
    return {
      job,
      base,
      agent: (name, inputs, expect, saveAs) => this.#agent(at, name, inputs, { expect, saveAs }),
      report: (line) => {
        this.#deps.report(`${job.id} ${job.stage}: ${line}`);
      },
      read: (name) => folder.read(job.id, name),
      write: async (name, text) => {
        await this.#write(job.id, name, text);
      },
      reviewed: (lens, verdict) =>
        this.#deps.spine.observer.reviewed(job, lens, verdict, this.#deps.clock.now()),
      runGate: (band) => this.#runGate(at, band),
      browse: browseWith(this.#deps, at),
      changedPaths: (from = base.sha, to) => trees.changedPaths(tree, from, to),
      head: () => trees.head(tree),
      state: () => trees.state(tree),
      diff: () =>
        trees.diff(tree, base.sha, MAX_DIFF_CHARS).catch(failStage('the diff could not be made')),
      additions: () =>
        trees.additions(tree, base.sha).catch(failStage('the change could not be scanned')),
      squash: (head, message) => trees.squash(head, base.sha, message),
      repository: trees.root,
      host: this.#deps.host,
      signal,
      privateFolders: foldersOf(tree.path, trees.root),
      expectUntouched: () => this.#expectUntouched(job.id),
      resetTo: (sha, also) => trees.resetTo(tree, sha, also),
      commit: async (about, rules) => {
        await clearExchange(tree.path);
        return trees
          .commitAll(tree, `chore: ${about} (${job.id})`, rules)
          .catch(failStage(NOT_COMMITTED));
      },
      baseCode: () => trees.codeAtBase(base.sha, signal),
      basePaths: () => trees.pathsAtBase(base.sha),
      containsBase: () => trees.containsBase(tree, base.sha),
    };
  }

  /** The checks, then from the medium band on the deep checks, on one clean checkout. */
  async #runGate(at: At, band: RiskBand): Promise<GateResult> {
    const { job, base, tree, signal } = at;
    const { trees, gate } = this.#deps;
    const cwd = await trees.checkout(job.id, await trees.head(tree));
    const run = async (checksFile: string): Promise<GateResult> => {
      const timeoutMs = this.#deps.gateTimeoutMs ?? DEFAULT_GATE_TIMEOUT_MS;
      const result = await gate.run(
        { checksFile, cwd, baseSha: base.sha, timeoutMs, band },
        signal,
      );
      await this.#assertGitConfig(tree);
      return result;
    };
    try {
      const checks = await run(base.checksFile);
      if (!checks.passed || band === 'low' || base.deepChecksFile === undefined) return checks;
      const deep = await run(base.deepChecksFile);
      const log = `${checks.log}\n--- deep checks ---\n${deep.log}`;
      return { ...deep, durationMs: checks.durationMs + deep.durationMs, log };
    } finally {
      // A file still held open must not hide the gate's result; the next one retries.
      await trees.dropCheckout(job.id).catch(() => undefined);
    }
  }

  async #agent(
    at: At,
    name: AgentName,
    inputs: Readonly<Record<string, string>>,
    output: { expect: FirstLine; saveAs: string },
  ): Promise<StageOutput> {
    const { job, tree, signal } = at;
    const stage = await this.#stageRun(at, name);
    const { trees } = this.#deps;
    const { sha } = at.base;
    const docs = docsList(await trees.pathsAtBase(sha), await trees.changedPaths(tree, sha));
    await prepareExchange(tree.path, { ...inputs, [PROJECT_DOCS]: docs });
    this.#deps.report(
      `${job.id} ${job.stage}: ${name} (${stage.model}, at most ${String(stage.maxTurns)} turns, $${stage.maxBudgetUsd.toFixed(2)})`,
    );
    const before = await this.#deps.trees.state(tree);
    const result = await this.#deps.runner.run(stage, signal);
    await this.#assertGitConfig(tree);
    await this.#noteRun(job, name, stage, result);
    this.#deps.report(
      `${job.id} ${job.stage}: ${name} ${result.subtype}, ${String(result.numTurns)} turns, $${result.estimatedCostUsd.toFixed(2)}`,
    );
    if (result.isError) throw new StageOutputError(runFailure(name, stage.model, result));
    await this.#checkTree(name, tree, before.head);
    const definition = agentDefinition(name);
    const out = await readOutput(tree.path, definition.output, output.expect);
    if (name === 'verifier') {
      const leaks = leaksInJson(out.text);
      // Refused before it is kept anywhere, and never handed back to the agent.
      if (leaks.length > 0) {
        throw new DocumentRefusedError(
          `the agent's ${definition.output} holds ${leaks.join(', ')}`,
        );
      }
    }
    await this.#write(job.id, output.saveAs, out.text);
    return out;
  }

  /**
   * After any agent: the worktree is on the job's branch at the same commit; only those who
   * write files may have changed any, which the spine then commits.
   */
  async #checkTree(name: AgentName, tree: Worktree, headBefore: string): Promise<void> {
    const after = await this.#deps.trees.state(tree);
    if (!after.onBranch || (!WRITES_FILES.has(name) && !after.clean)) {
      throw new StageOutputError(`the ${name} agent left the worktree off its branch or unclean`);
    }
    if (after.head !== headBefore) {
      throw new StageOutputError(`the ${name} agent changed the branch`);
    }
  }

  async #stageRun(
    at: { job: Job; base: JobBase; tree: Worktree },
    name: AgentName,
  ): Promise<StageRun> {
    const { job, base, tree } = at;
    const definition = agentDefinition(name);
    const limits = limitsFor(base.config, definition.stage);
    const strong = definition.stage === 'review' && job.ruleBand === 'high';
    return {
      prompt:
        `You are the ${name} agent of the XYPE factory for ${job.id}. Follow the appended ` +
        `system prompt. Your inputs are in .xype-in/; write .xype-out/${definition.output}.`,
      systemPromptFile: await this.#write(
        job.id,
        `prompts/${name}.md`,
        await promptText(this.#deps.folder, job.id, name),
      ),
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
  async #noteRun(job: Job, name: AgentName, stage: StageRun, result: StageResult): Promise<void> {
    const at = this.#deps.clock.now();
    const line = {
      at: at.toISOString(),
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
    const text = JSON.stringify(line);
    await this.#deps.folder.append(job.id, RUNS_FILE, text);
    this.#runs += `${text}\n`;
    await this.#deps.spine.observer.agentRan(job, { at, agent: name, model: stage.model, result });
  }
}
