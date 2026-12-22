import { assertSubscription, type ClaudeAuth } from '#spine/claude-auth.ts';
import type { Clock } from '#spine/clock.ts';
import { ClaudeAuthError, FactoryError } from '#spine/errors.ts';
import { AGENT_STAGES, type FactoryConfig } from '#spine/factory-config.ts';
import type { GateRunner } from '#spine/gate.ts';
import type { IssueSource } from '#spine/issues.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import type { ClaudeRunner } from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import { Worktrees } from '#spine/worktrees.ts';
import type { Job, Stage } from '#spine/job.ts';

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
  /** Reads the person's lines, blank ones too; empty when they gave none. */
  readonly ask: (question: string) => Promise<string>;
  /** Fires on Ctrl+C or SIGTERM. */
  readonly signal: AbortSignal;
  /** Files the integrity check also watches (the pack's hooks, user-level settings). */
  readonly watch: ReadonlyMap<string, string>;
  /** Real runs stop before this stage (review, until slice 4.4); undefined runs on. */
  readonly stopBefore: Stage | undefined;
  /** The project's issue source; IssueSourceError when it has none (no gh, not GitHub). */
  readonly issues: (root: string) => Promise<IssueSource>;
  /** Milliseconds between two polls of `watch`. */
  readonly watchEvery: number;
}

export interface FactoryCommand {
  readonly spine: Spine;
  readonly root: string;
  readonly clock: Clock;
  readonly out: (text: string) => void;
  readonly interactive: boolean;
  readonly wiring: FactoryWiring;
}

const NOT_FOUND =
  'claude was not found. Install Claude Code (https://code.claude.com/docs/en/setup), ' +
  'or set XYPE_CLAUDE_PATH to its absolute path.';

export function claudeOf(wiring: FactoryWiring): NonNullable<FactoryWiring['claude']> {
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
function idle(job: Job, stopBefore: Stage | undefined): string | undefined {
  if (job.status !== 'active') return 'nothing to run';
  if (job.stage === stopBefore) return 'real runs stop here until slice 4.4';
  return job.stage === 'pr' ? 'the pull request stage arrives in slice 4.5' : undefined;
}

/** One job line for the terminal: id, stage and status only. */
export function jobLine(job: Job): string {
  return `${job.id}\t${job.stage}\t${job.status}`;
}

/** The orchestrator for this project with the given runner and the wiring's adapters. */
export async function orchestratorFor(
  command: FactoryCommand,
  runner: ClaudeRunner,
): Promise<Orchestrator> {
  const { wiring } = command;
  return new Orchestrator({
    spine: command.spine,
    folder: new JobFolder(command.root),
    trees: await Worktrees.open(command.root, wiring.xypeHome),
    runner,
    gate: wiring.gate,
    clock: command.clock,
    report: command.out,
    watch: wiring.watch,
    ...(wiring.stopBefore === undefined ? {} : { stopBefore: wiring.stopBefore }),
  });
}

async function runJob(id: string, command: FactoryCommand): Promise<number> {
  const { spine, wiring, out } = command;
  if (!command.interactive) throw new FactoryError('run needs a person at an interactive terminal');
  const claude = claudeOf(wiring);
  assertSubscription(await claude.auth.status(wiring.signal));
  const before = await spine.get(id);
  const orchestrator = await orchestratorFor(command, claude.runner);
  const why = idle(before, wiring.stopBefore);
  if (why !== undefined) {
    await orchestrator.cleanUp(before);
    out(`${jobLine(before)}: ${why}`);
    return 0;
  }
  const preview = await orchestrator.preview(id);
  out(
    `${id} is at ${before.stage}, base ${preview.sha.slice(0, 12)}. Stages use your Claude plan:`,
  );
  runPlan(preview.config).forEach((line) => {
    out(line);
  });
  if (!(await wiring.confirm(`Run ${id} until it needs you? [y/N] `))) {
    out('Nothing ran.');
    return 0;
  }
  out(jobLine(await orchestrator.run(id, wiring.signal, preview.sha)));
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
