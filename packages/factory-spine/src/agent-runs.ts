import { randomUUID } from 'node:crypto';

import { agentDefinition, type AgentName } from 'factory-pack';
import { GATE, JOBS } from 'xype-config';

import type { Activity } from '#spine/activity.ts';
import { runInBox, type BoxAt, type BoxDeps } from '#spine/box-steps.ts';
import type { Clock } from '#spine/clock.ts';
import { BoxError, DocumentRefusedError, JobLimitError, StageOutputError } from '#spine/errors.ts';
import { promptText } from '#spine/job-base.ts';
import type { GateResult } from '#spine/gate.ts';
import {
  allowedFor,
  leftOf,
  usageOf,
  usageText,
  usedUpLimit,
  type Usage,
} from '#spine/job-usage.ts';
import { leaksInJson } from '#spine/leaks.ts';
import { docsList, PROJECT_DOCS } from '#spine/project-docs.ts';
import { RUNS_FILE } from '#spine/run-lines.ts';
import { RunGuard } from '#spine/run-guard.ts';
import {
  MAX_BUDGET,
  MAX_TURNS,
  runFailure,
  type StageResult,
  type StageRun,
} from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import { prepareExchange, readOutput, type FirstLine, type StageOutput } from '#spine/stage-io.ts';
import { markOf, type Mark } from '#spine/step-record.ts';
import { stageRunOf } from '#spine/stage-run.ts';
import type { Worktree } from '#spine/worktrees.ts';

const WRITES_FILES: ReadonlySet<AgentName> = new Set(['test-writer', 'builder']);

export interface AgentRunsDeps extends BoxDeps {
  readonly spine: Spine;
  readonly clock: Clock;
  readonly report: (line: string) => void;
  readonly activity?: Activity;
}

/** What the integrity check of the running step has to know. */
export interface StepGuard {
  write(id: string, name: string, text: string): Promise<string>;
  /** Called before and after a line is added to `runs.jsonl`. */
  noted(id: string): Promise<void>;
  assertGitConfig(tree: Worktree): Promise<void>;
}

interface Started {
  readonly at: BoxAt;
  readonly name: AgentName;
  readonly stage: StageRun;
}

const NO_LIMIT: Usage = { turns: Infinity, costUsd: Infinity, ms: Infinity };

/** The same run, with no more than what is left for the job; the run itself when that is enough. */
function within(stage: StageRun, { turns, costUsd }: Usage): StageRun {
  if (stage.maxTurns <= turns && stage.maxBudgetUsd <= costUsd) return stage;
  return {
    ...stage,
    maxTurns: Math.min(stage.maxTurns, turns),
    maxBudgetUsd: Math.min(stage.maxBudgetUsd, costUsd),
  };
}

/** Whether the run used up exactly what the job had less of than the stage may use. */
const hitJobLimit = (subtype: string, stage: StageRun, full: StageRun): boolean =>
  (subtype === MAX_TURNS && stage.maxTurns < full.maxTurns) ||
  (subtype === MAX_BUDGET && stage.maxBudgetUsd < full.maxBudgetUsd);

/** Runs a job's agents one step at a time, checks what they leave and notes what they used. */
export class AgentRuns {
  readonly #deps: AgentRunsDeps;
  readonly #guard: StepGuard;
  /** What `runs.jsonl` holds: only the spine's own lines. */
  #runs = '';

  constructor(deps: AgentRunsDeps, guard: StepGuard) {
    this.#deps = deps;
    this.#guard = guard;
  }

  async open(id: string): Promise<void> {
    this.#runs = (await this.#deps.folder.read(id, RUNS_FILE)) ?? '';
    if (this.#runs === '' || this.#runs.endsWith('\n')) return;
    // The last line was cut off; the next one must not become a part of it.
    this.#runs += '\n';
    await this.#deps.folder.write(id, RUNS_FILE, this.#runs);
  }

  /** What `runs.jsonl` must go on from, should this program be ended. */
  get mark(): Mark {
    return markOf(this.#runs);
  }

  /** Whether `runs.jsonl` holds nothing but what the spine wrote. */
  async untouched(id: string): Promise<boolean> {
    return ((await this.#deps.folder.read(id, RUNS_FILE)) ?? '') === this.#runs;
  }

  /** What the job may still use; JobLimitError when that is nothing. */
  #left(at: BoxAt, over: (left: Usage) => boolean): Usage {
    // A check before the merge is asked for each time, and is not the job's own way on.
    if (at.job.status !== 'active') return NO_LIMIT;
    const left = leftOf(allowedFor(at.job, at.base.config.job), usageOf(this.#runs));
    if (over(left)) throw new JobLimitError(this.#limitText(at));
    return left;
  }

  #limitText({ job, base }: BoxAt): string {
    const used = usageText(usageOf(this.#runs), allowedFor(job, base.config.job));
    return `the job used up its limits: ${used}`;
  }

  /** Runs the checks in the time the job has left. They use no turns and no money. */
  async checked(
    at: BoxAt,
    fullMs: number,
    work: (timeoutMs: number) => Promise<GateResult>,
  ): Promise<GateResult> {
    const { job } = at;
    const left = this.#left(at, ({ ms }) => ms <= 0);
    const timeoutMs = Math.max(GATE.minTimeoutMs, Math.min(fullMs, Math.floor(left.ms)));
    const about = { stage: job.stage, run: randomUUID() };
    const began = this.#deps.clock.now();
    await this.#note(job.id, { at: began.toISOString(), ...about, began: true, maxMs: timeoutMs });
    let checks = 'stopped';
    try {
      const result = await work(timeoutMs);
      checks = result.passed ? 'passed' : result.timedOut ? 'timed-out' : 'failed';
      // An install can run out of its own time while the job has some left.
      const jobIsOut = timeoutMs < fullMs && this.#since(began).durationMs >= timeoutMs;
      if (result.timedOut && jobIsOut) throw new JobLimitError(this.#limitText(at));
      return result;
    } finally {
      await this.#note(job.id, { ...this.#since(began), ...about, checks });
    }
  }

  #since(began: Date): { readonly at: string; readonly durationMs: number } {
    const now = this.#deps.clock.now();
    return { at: now.toISOString(), durationMs: now.getTime() - began.getTime() };
  }

  async #note(id: string, line: object): Promise<void> {
    const text = JSON.stringify(line);
    await this.#guard.noted(id);
    await this.#deps.folder.append(id, RUNS_FILE, text);
    this.#runs += `${text}\n`;
    // Again, so that this line too must still be there after a run that was killed.
    await this.#guard.noted(id);
  }

  /**
   * Runs the agent under the spine's own watch. It is noted before it begins, so one whose
   * spine is killed is counted too, and one that ends without a result with what was seen.
   */
  async #watched({ at, name, stage }: Started, leftMs: number): Promise<StageResult> {
    const { job, signal } = at;
    const run = randomUUID();
    const about = { stage: job.stage, agent: name, model: stage.model, run };
    const began = this.#deps.clock.now();
    const { maxTurns, maxBudgetUsd } = stage;
    const maxMs = Math.min(leftMs, JOBS.killedRunMs);
    const limits = { maxTurns, maxBudgetUsd, maxMs };
    const start = { at: began.toISOString(), ...about, began: true, ...limits };
    await this.#note(job.id, start);
    const guard = new RunGuard(signal, leftMs);
    try {
      const { runner } = this.#deps;
      const watched = { ...at, signal: guard.signal };
      const result = await (WRITES_FILES.has(name)
        ? runInBox(this.#deps, watched, stage, guard.onTool)
        : runner.run(stage, guard.signal, guard.onTool));
      await this.#noteRun({ at, name, stage }, { run, began }, result);
      return result;
    } catch (error) {
      // Without a box the agent never began.
      const least = error instanceof BoxError ? 0 : 1;
      const countedTurns = Math.min(guard.tools + least, maxTurns);
      const countedUsd = (maxBudgetUsd * countedTurns) / maxTurns;
      const end = guard.halt ?? 'broke-off';
      await this.#note(job.id, { ...this.#since(began), ...about, end, countedTurns, countedUsd });
      if (signal.aborted || guard.halt === undefined) throw error;
      if (guard.halt === 'time') throw new JobLimitError(this.#limitText(at));
      throw new StageOutputError(
        `the ${name} made no progress: the same call ${String(JOBS.sameCalls)} times with nothing new written`,
      );
    } finally {
      guard.close();
    }
  }

  async run(
    at: BoxAt,
    name: AgentName,
    inputs: Readonly<Record<string, string>>,
    output: { expect: FirstLine; saveAs: string },
  ): Promise<StageOutput> {
    const { job, tree, report } = at;
    const promptFile = await this.#guard.write(
      job.id,
      `prompts/${name}.md`,
      await promptText(this.#deps.folder, job.id, name),
    );
    const full = stageRunOf(at, name, promptFile);
    const left = this.#left(at, (rest) => usedUpLimit(rest) !== undefined);
    const stage = within(full, left);
    const { trees } = this.#deps;
    const { sha } = at.base;
    const docs = docsList(await trees.pathsAtBase(sha), await trees.changedPaths(tree, sha));
    await prepareExchange(tree.path, { ...inputs, [PROJECT_DOCS]: docs });
    report(
      `${name} (${stage.model}, at most ${String(stage.maxTurns)} turns, $${stage.maxBudgetUsd.toFixed(2)})`,
    );
    this.#deps.activity?.note('now', `${name} works (${stage.model})`);
    const before = await this.#deps.trees.state(tree);
    const result = await this.#watched({ at, name, stage }, left.ms);
    await this.#guard.assertGitConfig(tree);
    report(
      `${name} ${result.subtype}, ${String(result.numTurns)} turns, $${result.estimatedCostUsd.toFixed(2)}`,
    );
    // Stopped by what was left for the job and not by what the stage may use.
    if (hitJobLimit(result.subtype, stage, full)) throw new JobLimitError(this.#limitText(at));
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
    await this.#guard.write(job.id, output.saveAs, out.text);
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

  /** One metadata line per agent run (ids, counts, cost); never text (brief §5). */
  async #noteRun(
    { at: { job }, name, stage }: Started,
    { run, began }: { readonly run: string; readonly began: Date },
    result: StageResult,
  ): Promise<void> {
    const at = this.#deps.clock.now();
    const line = {
      at: at.toISOString(),
      stage: job.stage,
      agent: name,
      model: stage.model,
      run,
      sessionId: result.sessionId,
      subtype: result.subtype,
      isError: result.isError,
      turns: result.numTurns,
      durationMs: result.durationMs,
      // With the time its box took, which Claude Code does not know.
      tookMs: at.getTime() - began.getTime(),
      costUsd: result.estimatedCostUsd,
    };
    await this.#note(job.id, line);
    await this.#deps.spine.observer.agentRan(job, { at, agent: name, model: stage.model, result });
  }
}
