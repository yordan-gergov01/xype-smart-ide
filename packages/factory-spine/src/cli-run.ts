import { CLAUDE, GITHUB } from 'xype-config';

import { Activity } from '#spine/activity.ts';
import { assertSubscription, type ClaudeAuth } from '#spine/claude-auth.ts';
import type { ClaudeModels } from '#spine/claude-models.ts';
import { needsBox } from '#spine/box-steps.ts';
import type { Boxes } from '#spine/box/box.ts';
import { choicesFor, setModel, showModels } from '#spine/cli-models.ts';
import type { HubAccess } from '#spine/cli-hub.ts';
import { requirePublishedBase, type CodeHost } from '#spine/code-host.ts';
import type { BrowserChecker, BrowserExplorer } from '#spine/browser-checker.ts';
import type { Clock } from '#spine/clock.ts';
import { ClaudeAuthError, CodeHostError, FactoryError } from '#spine/errors.ts';
import {
  AGENT_STAGES,
  type FactoryConfig,
  type StageLimits,
  type VerifyConfig,
} from '#spine/factory-config.ts';
import { watchedBy } from '#spine/explore-state.ts';
import type { GateRunner } from '#spine/gate.ts';
import { NO_GH } from '#spine/gh-cli.ts';
import type { GitHubAccess } from '#spine/gh-login.ts';
import type { JiraAccess } from '#spine/cli-jira.ts';
import type { IssueSource } from '#spine/issues.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { allowedFor, usageOf, usageText, type Usage } from '#spine/job-usage.ts';
import { RUNS_FILE } from '#spine/run-lines.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import { RUN_LOCK, skipVerify } from '#spine/owner-decisions.ts';
import type { ProposalHost } from '#spine/proposal-host.ts';
import type { ClaudeRunner } from '#spine/runner.ts';
import type { Spine } from '#spine/spine.ts';
import type { TestAccountStore } from '#spine/test-account.ts';
import { Worktrees } from '#spine/worktrees.ts';
import type { Job } from '#spine/job.ts';

/**
 * The adapters the factory commands use. The CLI's entry builds the real ones (the user's
 * `claude`, Docker); tests pass fakes. `claude` is undefined when it was not found.
 */
export interface FactoryWiring {
  readonly claude:
    | { readonly auth: ClaudeAuth; readonly runner: ClaudeRunner; readonly models: ClaudeModels }
    | undefined;
  /** The closed boxes every command of an agent and the checks run in. */
  readonly boxes: Boxes;
  readonly gate: GateRunner;
  /** Checks and explores deployed work in a browser. */
  readonly browser: BrowserChecker & BrowserExplorer;
  readonly xypeHome: string;
  /** Starts `claude auth login`; resolves with its exit code. */
  readonly login: () => Promise<number>;
  /** The person's sign-in to GitHub; undefined without `gh`. */
  readonly github?: GitHubAccess | undefined;
  /** Shows a text to read before the next question where no log keeps it; without it, `out`. */
  readonly show?: ((text: string) => void) | undefined;
  /** Shows the short code the person types on GitHub's own page. */
  readonly showCode?: ((code: string) => void) | undefined;
  readonly confirm: (question: string) => Promise<boolean>;
  /** Reads the person's lines, blank ones too; empty when they gave none. */
  readonly ask: (question: string) => Promise<string>;
  /** Reads one line exactly as typed; a `hidden` one does not show. */
  readonly line: (question: string, hidden: boolean) => Promise<string>;
  /** Where the project's test account for the browser checks is kept. */
  readonly accounts: TestAccountStore;
  /** Fires on Ctrl+C or SIGTERM. */
  readonly signal: AbortSignal;
  /** Files the integrity check also watches (the pack's hooks, user-level settings). */
  readonly watch: ReadonlyMap<string, string>;
  /** The project's issue source; InboundSourceError when it has none (no gh, not GitHub). */
  readonly issues: (root: string) => Promise<IssueSource>;
  /** Reads the project's Jira as the person who signed in. */
  readonly jira?: JiraAccess | undefined;
  /** Where the project's work is published; CodeHostError when it has no such place. */
  readonly host: (root: string) => Promise<CodeHost>;
  /** Where the explorer's proposals go; CodeHostError when the project has no such place. */
  readonly proposals: (root: string) => Promise<ProposalHost>;
  /** Milliseconds between two polls of `watch`. */
  readonly watchEvery: number;
  /** The hub this user's jobs are reported to; undefined when none is configured. */
  readonly hub?: HubAccess | undefined;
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
  `claude was not found. Install Claude Code (${CLAUDE.installPage}), ` +
  'or set XYPE_CLAUDE_PATH to its absolute path.';

export function claudeOf(wiring: FactoryWiring): NonNullable<FactoryWiring['claude']> {
  if (wiring.claude === undefined) throw new ClaudeAuthError(NOT_FOUND);
  return wiring.claude;
}

/** The stages, models and caps a person agrees to before anything is spent. */
export function runPlan(config: FactoryConfig): string[] {
  return AGENT_STAGES.map((stage) => planLine(stage, config.stages[stage]));
}

export function planLine(stage: string, limits: StageLimits, per = 'run'): string {
  const strong = limits.modelHighRisk === undefined ? '' : ` (high risk: ${limits.modelHighRisk})`;
  return `  ${stage.padEnd(7)} ${limits.model}${strong}, at most ${String(limits.maxTurns)} turns and $${limits.maxBudgetUsd.toFixed(2)} per ${per}`;
}

export const signInWords = ({ signIn }: VerifyConfig): string =>
  signIn === undefined ? 'without a sign-in' : 'signs the test account in';

/** One job line for the terminal: id, stage and status only. */
export function jobLine(job: Job): string {
  return `${job.id}\t${job.stage}\t${job.status}`;
}

/** The orchestrator for this project with the given runner and the wiring's adapters. */
export async function orchestratorFor(
  command: FactoryCommand,
  runner: ClaudeRunner,
  host: CodeHost,
): Promise<Orchestrator> {
  const { wiring } = command;
  const trees = await Worktrees.open(command.root, wiring.xypeHome);
  const folder = new JobFolder(command.root);
  const activity = new Activity(folder, command.clock);
  return new Orchestrator({
    spine: command.spine,
    folder,
    trees,
    activity,
    runner: activity.watched(runner),
    boxes: wiring.boxes,
    gate: wiring.gate,
    browser: wiring.browser,
    accounts: wiring.accounts,
    host,
    clock: command.clock,
    report: (line) => {
      activity.note('step', line);
      command.out(line);
    },
    watch: watchedBy(wiring, trees),
    models: await choicesFor(trees, wiring.xypeHome),
  });
}

/** The plan the person agrees to: what each stage may cost, and what will be published. */
async function showPlan(
  { job, used }: { readonly job: Job; readonly used: Usage },
  { sha, config }: { readonly sha: string; readonly config: FactoryConfig },
  host: CodeHost,
  { wiring, out }: FactoryCommand,
): Promise<void> {
  const { id, stage } = job;
  const inAll = `  in all  ${usageText(used, allowedFor(job, config.job))} for all runs of the job`;
  if (stage === 'verify' && config.verify !== undefined) {
    const { address } = config.verify;
    out(
      `${id} is merged. The verifier writes checks on your Claude plan, and a browser runs them:`,
    );
    out(planLine('verify', config.verify));
    out(inAll);
    const signIn = signInWords(config.verify);
    out(`  browser opens only ${address}, ${signIn}, and clicks and types there`);
    out(`Say yes only once the merged change is deployed at ${address}.`);
    return;
  }
  // Before anything is paid for: from another base no pull request could be opened.
  await requirePublishedBase(host, sha, wiring.signal);
  const base = `${id} is at ${stage}, base ${sha.slice(0, 12)}.`;
  if (stage === 'pr') out(base);
  else
    [`${base} Stages use your Claude plan:`, ...runPlan(config)].forEach((line) => {
      out(line);
    });
  if (stage !== 'pr') out(inAll);
  if (stage !== 'intake' && stage !== 'spec') {
    out(`  pr      pushes factory/${id} to ${host.name} and opens a pull request there`);
  }
}

async function runJob(id: string, command: FactoryCommand): Promise<number> {
  const { spine, wiring, out } = command;
  if (!command.interactive) throw new FactoryError('run needs a person at an interactive terminal');
  const skipped = await skipVerify(spine, new JobFolder(command.root), id);
  if (skipped !== undefined) return reportMerged(skipped, command);
  const claude = claudeOf(wiring);
  assertSubscription(await claude.auth.status(wiring.signal));
  const before = await spine.get(id);
  if (before.status !== 'active') {
    await removeFinishedWorktree(before, command.root, wiring);
    out(`${jobLine(before)}: nothing to run`);
    return 0;
  }
  // Asked once: the work goes where the person was told, whatever becomes of the remote.
  const host = await wiring.host(command.root);
  const orchestrator = await orchestratorFor(command, claude.runner, host);
  const preview = await orchestrator.preview(id);
  if (needsBox(before)) await wiring.boxes.ready(wiring.signal);
  const used = usageOf((await new JobFolder(command.root).read(id, RUNS_FILE)) ?? '');
  await showPlan({ job: before, used }, preview, host, command);
  if (!(await wiring.confirm(`Run ${id} until it needs you? [y/N] `))) {
    out('Nothing ran.');
    return 0;
  }
  out(jobLine(await orchestrator.run(id, wiring.signal, preview.sha)));
  return 0;
}

/** One job line for merged work, with why it was not checked. */
export async function reportMerged(
  job: Job,
  { root, wiring, out }: FactoryCommand,
): Promise<number> {
  await removeFinishedWorktree(job, root, wiring);
  if (job.history.at(-1)?.event === 'verify.skipped') {
    out(`${job.id}: verify skipped: .factory/config.json names no address to check at`);
  } else if (job.status === 'active') {
    out(`${job.id}: once the change is deployed, run ${job.id} checks it in a browser`);
  }
  out(jobLine(job));
  return 0;
}

/** After a person cancels or records the merge: the job's worktree goes, its branch stays. */
export async function removeFinishedWorktree(
  job: Job,
  root: string,
  wiring: FactoryWiring,
): Promise<void> {
  const { kind } = await new JobFolder(root).lock(job.id, RUN_LOCK);
  // A run in progress removes the worktree itself when it sees the job finished.
  if (kind !== 'held' && (job.status === 'done' || job.status === 'rejected')) {
    await (await Worktrees.open(root, wiring.xypeHome)).remove(job.id);
  }
}

async function showSignIn({ wiring, out }: FactoryCommand): Promise<number> {
  if (wiring.claude === undefined) {
    out(`claude: not found\n${NOT_FOUND}`);
    return 1;
  }
  const status = await wiring.claude.auth.status(wiring.signal);
  out(`claude: found\nsign-in: ${status.loggedIn ? status.method : 'none'}`);
  return 0;
}

/** `github-login`: GitHub's own sign-in, with a short code the person types on its page. */
async function signInToGitHub({ wiring, out }: FactoryCommand): Promise<number> {
  const { github, signal } = wiring;
  if (github === undefined) throw new CodeHostError(NO_GH);
  const show =
    wiring.showCode ??
    ((code: string) => {
      out(`Type the code ${code} on ${GITHUB.signInPage}`);
    });
  const done = await github.signIn(show, signal);
  if (signal.aborted) throw new FactoryError('Stopped.');
  out(done ? 'Signed in to GitHub.' : 'The sign-in to GitHub did not finish.');
  return done ? 0 : 1;
}

/** `run`, `models`, `set-model` and the sign-ins; undefined for any other command. */
export async function factoryCommand(
  name: string,
  arg: string | undefined,
  command: FactoryCommand,
): Promise<number | undefined> {
  const { wiring } = command;
  if (name === 'run') return runJob(arg ?? '', command);
  if (name === 'models') return showModels(command);
  if (name === 'set-model') return setModel(arg ?? '', command);
  if (name === 'login') {
    claudeOf(wiring);
    return wiring.login();
  }
  if (name === 'github-login') return signInToGitHub(command);
  return name === 'auth' ? showSignIn(command) : undefined;
}
