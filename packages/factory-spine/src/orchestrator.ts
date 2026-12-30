import { homedir, tmpdir } from 'node:os';

import { DOCUMENTS, GATE } from 'xype-config';

import type { Activity } from '#spine/activity.ts';
import { endingOf, needsBox, readyBoxes, runChecks, type BoxAt } from '#spine/box-steps.ts';
import type { Boxes } from '#spine/box/box.ts';
import type { BrowserChecker } from '#spine/browser-checker.ts';
import type { CodeHost } from '#spine/code-host.ts';
import { refuseAfterTrial } from '#spine/checks-trial.ts';
import { AgentRuns } from '#spine/agent-runs.ts';
import { troubleOf, type Trouble } from '#spine/run-facts.ts';
import { RUNS_FILE } from '#spine/run-lines.ts';
import { noteTrouble } from '#spine/troubles.ts';
import type { Clock } from '#spine/clock.ts';
import {
  checkCutOffSteps,
  holdJobs,
  integrityScope,
  refuseHeld,
  type IntegrityDeps,
} from '#spine/cut-off-steps.ts';
import {
  BoxError,
  FactoryError,
  GateAbortedError,
  GitError,
  JobLimitError,
  RunnerAbortedError,
  RunnerError,
  StageOutputError,
  UnsafePathError,
} from '#spine/errors.ts';
import { parseFactoryConfig, type FactoryConfig } from '#spine/factory-config.ts';
import type { GateResult, GateRunner } from '#spine/gate.ts';
import { refuseFilters } from '#spine/git.ts';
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
  loadBox,
  snapshotBase,
  type JobBase,
} from '#spine/job-base.ts';
import { serializeJob } from '#spine/job-file.ts';
import type { Job, RiskBand } from '#spine/job.ts';
import { withoutLeaks } from '#spine/leaks.ts';
import { browseWith } from '#spine/browse.ts';
import { assertNothingRuns, digestOf, RUN_LOCK } from '#spine/owner-decisions.ts';
import { checkPreview, type PreviewRecord } from '#spine/preview-check.ts';
import type { PrivateFolder } from '#spine/public-text.ts';
import type { ClaudeRunner } from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import { stopNote } from '#spine/stop-notes.ts';
import type { TestAccountStore } from '#spine/test-account.ts';
import { clearExchange } from '#spine/stage-io.ts';
import { withChoices, type ModelChoices } from '#spine/model-choice.ts';
import { StepRecord } from '#spine/step-record.ts';
import { isStepStage, STEPS } from '#spine/stage-steps.ts';
import { LAST_PROBLEM, type StageContext } from '#spine/step-context.ts';
import type { FactoryEvent } from '#spine/transitions.ts';
import type { Worktree } from '#spine/worktrees.ts';

export interface OrchestratorDeps extends IntegrityDeps {
  readonly spine: Spine;
  readonly runner: ClaudeRunner;
  /** Where agents run their commands, and the checks. */
  readonly boxes: Boxes;
  readonly gate: GateRunner;
  readonly browser: BrowserChecker;
  readonly accounts: TestAccountStore;
  readonly clock: Clock;
  /** Where the work is published: the place the person was shown. */
  readonly host: CodeHost;
  readonly gateTimeoutMs?: number;
  /** What the person who watches is shown; it hears of `report` and the runner by itself. */
  readonly activity?: Activity;
  /** The person's models, read once: the run uses what the plan showed. */
  readonly models?: ModelChoices;
}

const NOT_COMMITTED =
  'the work could not be committed: a nested repository, a link in the place of a test, or a ' +
  'file git cannot store is in the way';

/** Turns a git or path error, which an agent's files can cause, into a failed stage. */
function failStage(reason: string): (error: unknown) => never {
  return (error) => {
    if (error instanceof GitError || error instanceof UnsafePathError) {
      throw new StageOutputError(reason);
    }
    throw error;
  };
}

/** Why a step failed, for a person to look at; undefined for an error that ends the run. */
function whyFailed(error: unknown): string | undefined {
  const known = [StageOutputError, RunnerError, BoxError, JobLimitError];
  if (known.some((kind) => error instanceof kind)) return (error as FactoryError).message;
  // What an agent left can break git; a person then resumes or sends the spec back.
  const broken = error instanceof GitError || error instanceof UnsafePathError;
  return broken ? 'git could not read the worktree' : undefined;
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
  readonly #agents: AgentRuns;
  /** Job-folder names the current step wrote, with the digest of what it wrote. */
  #written = new Map<string, string>();
  /** The snapshot before the current step. */
  #before: IntegritySnapshot = new Map();
  /** The shared git config and worktree link digest at the start of the step. */
  #gitConfig = '';
  /** What a step that did not succeed says to the job. */
  #failure: FactoryEvent = { type: 'stage.failed' };
  /** The snapshot after the previous step of this run. */
  #lastAfter: IntegritySnapshot | undefined;

  constructor(deps: OrchestratorDeps) {
    this.#deps = deps;
    this.#agents = new AgentRuns(deps, {
      write: (id, name, text) => this.#write(id, name, text),
      noted: (id) => this.#save(id),
      assertGitConfig: (tree) => this.#assertGitConfig(tree),
    });
  }

  /**
   * The base and config a run would use, writing nothing: the job's base copy once it has
   * one, otherwise the project's current commit and its committed config. Pass the `sha`
   * to `run`, so the job starts from what the person saw.
   */
  async preview(id?: string): Promise<{ readonly sha: string; readonly config: FactoryConfig }> {
    const { folder, spine, trees } = this.#deps;
    if (id !== undefined && (await folder.read(id, 'base/sha')) !== undefined) {
      const base = await loadBase(folder, id);
      if (needsBox(await spine.get(id))) await loadBox(folder, id);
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

  /** Holds the job for `work`, and notes for the person what happens in it. */
  #held<T>(id: string, work: () => Promise<T>): Promise<T> {
    const { folder, spine, activity } = this.#deps;
    return folder.locked(id, RUN_LOCK, async () => {
      // Another job's run would take this one's files for tampering, and the other way round;
      // so nothing is written before it is known that none runs.
      await assertNothingRuns(spine, folder, id);
      return activity === undefined ? work() : activity.during(id, work);
    });
  }

  /** Runs the job; a new job starts from `baseSha` when given (the previewed commit). */
  async run(id: string, signal: AbortSignal, baseSha?: string): Promise<Job> {
    const { spine } = this.#deps;
    return this.#held(id, async () => {
      let job = await spine.get(id);
      if (job.status !== 'active') {
        await this.cleanUp(job);
        return job;
      }
      const at = await this.#open(id, signal, baseSha);
      while (job.status === 'active' && isStepStage(job.stage)) {
        const stage = STEPS[job.stage];
        this.#deps.activity?.note('now', `the ${job.stage} step`);
        const event = (await this.#step({ ...at, job }, stage)) ?? this.#failure;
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
    const { spine } = this.#deps;
    return this.#held(id, async () => {
      const job = await spine.get(id);
      if (job.stage !== 'merge' || job.status !== 'waiting-human') {
        throw new FactoryError(`${id} has no pull request that waits`);
      }
      return this.#step({ ...(await this.#open(id, signal)), job }, checkPreview);
    });
  }

  /** What every step of a job needs, once nothing stands in the way of going on with it. */
  async #open(id: string, signal: AbortSignal, baseSha?: string): Promise<Omit<At, 'job'>> {
    const { trees, watch } = this.#deps;
    await refuseAfterTrial(trees, watch ?? new Map<string, string>());
    // Until the cut-off steps are compared, a note in this job would look like their change.
    await checkCutOffSteps(this.#deps);
    try {
      return await this.#prepare(id, signal, baseSha);
    } catch (error) {
      const note = async (trouble: Trouble): Promise<void> =>
        noteTrouble(this.#deps, await this.#deps.spine.get(id), trouble);
      if (!signal.aborted) await this.#troubled(error, note);
      throw error;
    }
  }

  async #prepare(id: string, signal: AbortSignal, baseSha?: string): Promise<Omit<At, 'job'>> {
    const { folder, spine, trees } = this.#deps;
    await refuseHeld(folder, id, await spine.list());
    await refuseFilters(trees.root);
    await snapshotBase(folder, trees, id, baseSha);
    const loaded = await loadBase(folder, id);
    const base = { ...loaded, config: this.#withModels(loaded.config) };
    const tree = await trees.ensure(id, base.sha);
    await readyBoxes(this.#deps, await spine.get(id), signal);
    this.#lastAfter = undefined;
    await this.#agents.open(id);
    return { base, tree, signal };
  }

  /** Notes a trouble as well as it can: why the work failed matters more than the note. */
  async #troubled(error: unknown, note: (trouble: Trouble) => Promise<void>): Promise<void> {
    const trouble = troubleOf(error);
    if (trouble === undefined) return;
    try {
      await note(trouble);
    } catch {
      this.#deps.report('a trouble could not be noted for the evaluation');
    }
  }

  /** Notes how far the step is, for the comparison after a run that was cut off. */
  #save(id: string): Promise<void> {
    return this.#record(id).save(this.#before, this.#written, this.#agents.mark);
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
    await this.#save(job.id);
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
    if (!(await this.#agents.untouched(job.id))) {
      changed.push(`jobs/${job.id}/${RUNS_FILE}`);
    }
    if (changed.length > 0) await holdJobs(this.#deps, { id: job.id, step: job.stage }, changed);
    await this.#record(job.id).clear();
    return changed.length === 0;
  }

  /** The step itself; undefined when its agent, gate or output failed. A stop is rethrown. */
  async #runStep<T>(at: At, work: Work<T>): Promise<T | undefined> {
    const { job, tree, signal } = at;
    this.#failure = { type: 'stage.failed' };
    try {
      const result = await work(this.#context(at));
      await this.#noteProblem(job.id, '');
      return result;
    } catch (error) {
      if (signal.aborted) throw new RunnerAbortedError('the run was stopped');
      if (error instanceof RunnerAbortedError || error instanceof GateAbortedError) throw error;
      await this.#troubled(error, (trouble) => this.#agents.trouble(job, trouble));
      const why = whyFailed(error);
      if (why === undefined) throw error;
      if (error instanceof JobLimitError) this.#failure = { type: 'limit.reached' };
      this.#deps.report(`${job.id} ${job.stage}: failed: ${why}`);
      await this.#noteProblem(job.id, `${withoutLeaks(why)}\n`);
      return undefined;
    } finally {
      await clearExchange(tree.path);
    }
  }

  /** Keeps why the step stopped, for the person who decides what comes next. */
  async #noteProblem(id: string, why: string): Promise<void> {
    if (((await this.#deps.folder.read(id, LAST_PROBLEM)) ?? '') === why) return;
    await this.#write(id, LAST_PROBLEM, why);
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
    await this.#save(id);
    return this.#deps.folder.write(id, name, text);
  }

  #context(at: At): StageContext {
    const { job, base, tree, signal } = at;
    const { folder, trees } = this.#deps;
    const { maxDiff } = DOCUMENTS;
    return {
      job,
      base,
      agent: (name, inputs, expect, saveAs) =>
        this.#agents.run(this.#boxAt(at), name, inputs, { expect, saveAs }),
      report: (line) => {
        this.#deps.report(`${job.id} ${job.stage}: ${line}`);
      },
      read: (name) => folder.read(job.id, name),
      write: async (name, text) => {
        await this.#write(job.id, name, text);
      },
      ...this.#judgements(job),
      runGate: (band) => this.#runGate(at, band),
      browse: browseWith(this.#deps, at),
      changedPaths: (from = base.sha, to) => trees.changedPaths(tree, from, to),
      head: () => trees.head(tree),
      state: () => trees.state(tree),
      diff: () =>
        trees.diff(tree, base.sha, maxDiff).catch(failStage('the diff could not be made')),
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

  /** Tells the observer how agents' work was judged. */
  #judgements(job: Job): Pick<StageContext, 'reviewed' | 'settled' | 'answered'> {
    const { spine, clock } = this.#deps;
    return {
      reviewed: (lens, verdict) => spine.observer.reviewed(job, lens, verdict, clock.now()),
      settled: async (tallies) => {
        for (const tally of tallies) await spine.observer.settled(job, tally, clock.now());
      },
      answered: (agent, accepted) => spine.observer.answered(job, { agent, accepted }, clock.now()),
    };
  }

  /** What the steps in a box need of one step. */
  #boxAt(at: At): BoxAt {
    const { job } = at;
    const report = (line: string): void => {
      this.#deps.report(`${job.id} ${job.stage}: ${line}`);
    };
    return { ...at, report };
  }

  async #runGate(at: At, band: RiskBand): Promise<GateResult> {
    const full = this.#deps.gateTimeoutMs ?? GATE.timeoutMs;
    this.#deps.activity?.note('now', 'the checks run');
    const box = this.#boxAt(at);
    const result = await this.#agents.checked(box, full, (timeoutMs, onBox) =>
      runChecks(this.#deps, box, { band, timeoutMs, onBox }),
    );
    this.#deps.report(`${at.job.id} gate: ${endingOf(result)}`);
    await this.#assertGitConfig(at.tree);
    return result;
  }
}
