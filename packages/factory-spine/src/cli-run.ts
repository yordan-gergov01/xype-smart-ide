import { assertSubscription, type ClaudeAuth } from '#spine/claude-auth.ts';
import type { Clock } from '#spine/clock.ts';
import { ClaudeAuthError, FactoryError } from '#spine/errors.ts';
import { AGENT_STAGES, type FactoryConfig } from '#spine/factory-config.ts';
import type { GateRunner } from '#spine/gate.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import type { ClaudeRunner } from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import { Worktrees } from '#spine/worktrees.ts';
import type { Job } from '#spine/job.ts';

/**
 * The adapters the factory commands use. The CLI's entry builds the real ones (the user's
 * `claude`, the shell gate); tests pass fakes. `claude` is undefined when it was not found.
 */
export interface FactoryWiring {
  readonly claude: { readonly auth: ClaudeAuth; readonly runner: ClaudeRunner } | undefined;
  readonly gate: GateRunner;
  readonly xypeHome: string;
  /** Starts `claude auth login` in this terminal; resolves with its exit code. */
  readonly login: () => Promise<number>;
  readonly confirm: (question: string) => Promise<boolean>;
  /** Fires on Ctrl+C. */
  readonly signal: AbortSignal;
  /** False until slice 4.0b's protections exist: `run` then refuses to start `claude`. */
  readonly realRuns: boolean;
}

export interface FactoryCommand {
  readonly spine: Spine;
  readonly root: string;
  readonly clock: Clock;
  readonly out: (text: string) => void;
  readonly interactive: boolean;
  readonly wiring: FactoryWiring;
}

const REAL_RUNS_LATER =
  'Real runs start after slice 4.0b adds the integrity check and the git protections ' +
  '(ADR-0041 limits); until then the orchestrator runs only with the fake runner in tests.';

const NOT_FOUND =
  'claude was not found. Install Claude Code (https://code.claude.com/docs/en/setup), ' +
  'or set XYPE_CLAUDE_PATH to its absolute path.';

function claudeOf(wiring: FactoryWiring): NonNullable<FactoryWiring['claude']> {
  if (wiring.claude === undefined) throw new ClaudeAuthError(NOT_FOUND);
  return wiring.claude;
}

/** The stages, models and caps a person agrees to before anything is spent. */
export function runPlan(config: FactoryConfig): string[] {
  return AGENT_STAGES.map((stage) => {
    const limits = config.stages[stage];
    const strong =
      limits.modelHighRisk === undefined ? '' : ` (high risk: ${limits.modelHighRisk})`;
    return `  ${stage.padEnd(7)} ${limits.model}${strong}, at most ${String(limits.maxTurns)} turns and $${limits.maxBudgetUsd.toFixed(2)} per run`;
  });
}

/** Why a job has nothing to run now, or undefined when `run` should go ahead. */
function idle(job: Job): string | undefined {
  if (job.status !== 'active') return 'nothing to run';
  return job.stage === 'pr' ? 'the pull request stage arrives in slice 4.5' : undefined;
}

async function runJob(id: string, command: FactoryCommand): Promise<number> {
  const { spine, wiring, out } = command;
  if (!command.interactive) throw new FactoryError('run needs a person at an interactive terminal');
  if (!wiring.realRuns) throw new FactoryError(REAL_RUNS_LATER);
  const claude = claudeOf(wiring);
  assertSubscription(await claude.auth.status(wiring.signal));
  const before = await spine.get(id);
  const trees = await Worktrees.open(command.root, wiring.xypeHome);
  const orchestrator = new Orchestrator({
    spine,
    folder: new JobFolder(command.root),
    trees,
    runner: claude.runner,
    gate: wiring.gate,
    clock: command.clock,
    report: out,
  });
  const why = idle(before);
  if (why !== undefined) {
    await orchestrator.cleanUp(before);
    out(`${id}\t${before.stage}\t${before.status}: ${why}`);
    return 0;
  }
  out(`${id} is at ${before.stage}. Stages run with your Claude subscription:`);
  runPlan(await orchestrator.preview(id)).forEach((line) => {
    out(line);
  });
  if (!(await wiring.confirm(`Run ${id} until it needs you? [y/N] `))) {
    out('Nothing ran.');
    return 0;
  }
  const job = await orchestrator.run(id, wiring.signal);
  out(`${job.id}\t${job.stage}\t${job.status}`);
  return 0;
}

/** After a person cancels or records the merge: the job's worktree goes, its branch stays. */
export async function removeFinishedWorktree(
  job: Job,
  root: string,
  wiring: FactoryWiring,
): Promise<void> {
  const running = await new JobFolder(root).read(job.id, 'run.lock');
  // A run in progress removes the worktree itself when it sees the job finished.
  if (running === undefined && (job.status === 'done' || job.status === 'rejected')) {
    await (await Worktrees.open(root, wiring.xypeHome)).remove(job.id);
  }
}

/** `run`, `login` and `auth`; undefined for any other command. */
export async function factoryCommand(
  name: string,
  arg: string | undefined,
  command: FactoryCommand,
): Promise<number | undefined> {
  const { wiring, out } = command;
  if (name === 'run') return runJob(arg ?? '', command);
  if (name === 'login') {
    claudeOf(wiring);
    return wiring.login();
  }
  if (name === 'auth') {
    if (wiring.claude === undefined) {
      out(`claude: not found\n${NOT_FOUND}`);
      return 1;
    }
    const status = await wiring.claude.auth.status(wiring.signal);
    out(`claude: found\nsign-in: ${status.loggedIn ? status.method : 'none'}`);
    return 0;
  }
  return undefined;
}
