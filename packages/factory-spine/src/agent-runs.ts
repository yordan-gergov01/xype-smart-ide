import { randomUUID } from 'node:crypto';

import { agentDefinition, type AgentName } from 'factory-pack';
import { GATE, JOBS } from 'xype-config';

import type { Activity } from '#spine/activity.ts';
import { runInBox, type BoxAt, type BoxDeps } from '#spine/box-steps.ts';
import type { Clock } from '#spine/clock.ts';
import { BoxError, DocumentRefusedError, JobLimitError, StageOutputError } from '#spine/errors.ts';
import { promptText } from '#spine/job-base.ts';
import type { GateResult } from '#spine/gate.ts';
import type { ChecksRun, RunFacts } from '#spine/job-observer.ts';
import type { Job } from '#spine/job.ts';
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
import {
  allBoxes,
  instructionsDigest,
  versionOf,
  type BoxFacts,
  type OnBox,
  type Trouble,
} from '#spine/run-facts.ts';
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
import { troubleLine } from '#spine/troubles.ts';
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
  /** Which instructions it has. */
  readonly instructions: string;
}

/** A run that began. */
interface Begun extends Started {
  readonly run: string;
  readonly began: Date;
  readonly guard: RunGuard;
  readonly boxes: readonly BoxFacts[];
}

/** What is told of a run however it ended. */
function factsOf({ guard, boxes, instructions }: Begun, result?: StageResult): RunFacts {
  const claude = versionOf(result?.claudeCodeVersion ?? null);
  const box = allBoxes(boxes);
  return {
    tools: guard.used,
    busy: guard.busy,
    instructions,
    ...(claude !== undefined && { claude }),
    ...(result?.tokens !== undefined && { tokens: result.tokens }),
    ...(box !== undefined && { box }),
  };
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
    work: (timeoutMs: number, onBox: OnBox) => Promise<GateResult>,
  ): Promise<GateResult> {
    const { job } = at;
    const left = this.#left(at, ({ ms }) => ms <= 0);
    const timeoutMs = Math.max(GATE.minTimeoutMs, Math.min(fullMs, Math.floor(left.ms)));
    const about = { stage: job.stage, run: randomUUID() };
    const began = this.#deps.clock.now();
    await this.#note(job.id, { at: began.toISOString(), ...about, began: true, maxMs: timeoutMs });
    let checks: ChecksRun['checks'] = 'stopped';
    const boxes: BoxFacts[] = [];
    try {
      const result = await work(timeoutMs, (box) => boxes.push(box));
      checks = result.passed ? 'passed' : result.timedOut ? 'timed-out' : 'failed';
      // An install can run out of its own time while the job has some left.
      const jobIsOut = timeoutMs < fullMs && this.#since(began).durationMs >= timeoutMs;
      if (result.timedOut && jobIsOut) throw new JobLimitError(this.#limitText(at));
      return result;
    } finally {
      const box = allBoxes(boxes);
      const ended = { ...this.#since(began), ...(box !== undefined && { box }) };
      await this.#note(job.id, { ...ended, ...about, checks });
      const at = this.#deps.clock.now();
      await this.#deps.spine.observer.checksRan(job, { ...ended, at, checks });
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

  /** Notes, inside a step, what outside the agents' work failed. */
  async trouble(job: Job, trouble: Trouble): Promise<void> {
    const at = this.#deps.clock.now();
    await this.#note(job.id, troubleLine(job, trouble, at));
    await this.#deps.spine.observer.troubled(job, trouble, at);
  }

  /**
   * Runs the agent under the spine's own watch. It is noted before it begins, so one whose
   * spine is killed is counted too, and one that ends without a result with what was seen.
   */
  async #watched(started: Started, leftMs: number): Promise<StageResult> {
    const { at, name, stage } = started;
    const { signal } = at;
    const run = randomUUID();
    const began = this.#deps.clock.now();
    const { maxTurns, maxBudgetUsd } = stage;
    const maxMs = Math.min(leftMs, JOBS.killedRunMs);
    const limits = { maxTurns, maxBudgetUsd, maxMs };
    const about = this.#about(started, run);
    await this.#note(at.job.id, { at: began.toISOString(), ...about, began: true, ...limits });
    const guard = new RunGuard(signal, leftMs);
    const boxes: BoxFacts[] = [];
    const begun: Begun = { ...started, run, began, guard, boxes };
    const { onTool, onBusy } = guard;
    try {
      const { runner } = this.#deps;
      const watched = { ...at, signal: guard.signal };
      const onBox: OnBox = (box) => boxes.push(box);
      const result = await (WRITES_FILES.has(name)
        ? runInBox(this.#deps, watched, stage, { onTool, onBusy, onBox })
        : runner.run(stage, guard.signal, onTool, onBusy));
      await this.#noteRun(begun, result);
      return result;
    } catch (error) {
      await this.#noteEnd(begun, error);
      if (signal.aborted || guard.halt === undefined) throw error;
      if (guard.halt === 'time') throw new JobLimitError(this.#limitText(at));
      throw new StageOutputError(
        `the ${name} made no progress: the same call ${String(JOBS.sameCalls)} times with nothing new written`,
      );
    } finally {
      guard.close();
    }
  }

  #about({ at, name, stage }: Started, run: string): object {
    return { stage: at.job.stage, agent: name, model: stage.model, run };
  }

  async run(
    at: BoxAt,
    name: AgentName,
    inputs: Readonly<Record<string, string>>,
    output: { expect: FirstLine; saveAs: string },
  ): Promise<StageOutput> {
    const { job, tree, report } = at;
    const prompt = await promptText(this.#deps.folder, job.id, name);
    const promptFile = await this.#guard.write(job.id, `prompts/${name}.md`, prompt);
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
    const result = await this.#watched(
      { at, name, stage, instructions: instructionsDigest(prompt) },
      left.ms,
    );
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
  async #noteRun(begun: Begun, result: StageResult): Promise<void> {
    const { job } = begun.at;
    const facts = factsOf(begun, result);
    const at = this.#deps.clock.now();
    await this.#note(job.id, {
      at: at.toISOString(),
      ...this.#about(begun, begun.run),
      sessionId: result.sessionId,
      subtype: result.subtype,
      isError: result.isError,
      turns: result.numTurns,
      durationMs: result.durationMs,
      // With the time its box took, which Claude Code does not know.
      tookMs: at.getTime() - begun.began.getTime(),
      costUsd: result.estimatedCostUsd,
      ...facts,
    });
    const { name: agent, stage } = begun;
    await this.#deps.spine.observer.agentRan(job, { at, agent, model: stage.model, result, facts });
  }

  /** The same for a run without a result: what the spine counted, at most what it might use. */
  async #noteEnd(begun: Begun, error: unknown): Promise<void> {
    const { at: where, name: agent, stage, guard } = begun;
    // Without a box the agent never began.
    const least = error instanceof BoxError ? 0 : 1;
    const countedTurns = Math.min(guard.tools + least, stage.maxTurns);
    const countedUsd = (stage.maxBudgetUsd * countedTurns) / stage.maxTurns;
    const end = guard.halt ?? 'broke-off';
    const facts = factsOf(begun);
    const { at, durationMs } = this.#since(begun.began);
    const about = this.#about(begun, begun.run);
    await this.#note(where.job.id, {
      ...{ at, durationMs, ...about, end, countedTurns, countedUsd },
      ...facts,
    });
    if (countedTurns === 0) return;
    const counted = { numTurns: countedTurns, durationMs, estimatedCostUsd: countedUsd };
    const result = { subtype: end, isError: true, ...counted } as const;
    const ran = { at: new Date(at), agent, model: stage.model, result, facts };
    await this.#deps.spine.observer.agentRan(where.job, ran);
  }
}
