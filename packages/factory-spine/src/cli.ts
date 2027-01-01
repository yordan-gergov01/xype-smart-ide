#!/usr/bin/env node
import { resolve } from 'node:path';

import { decideWithText } from '#spine/cli-decide.ts';
import { EXPLORE_COMMANDS, exploreCommand } from '#spine/cli-explore.ts';
import { refuseUnsafeStart } from '#spine/cli-guard.ts';
import { hubReporting, hubStatus } from '#spine/cli-hub.ts';
import { createFromIssue, watchIssues } from '#spine/cli-intake.ts';
import { JIRA_COMMANDS } from '#spine/cli-jira.ts';
import { followTickets, syncTickets } from '#spine/cli-tickets.ts';
import { ACCOUNT_COMMANDS, previewCommand } from '#spine/cli-preview.ts';
import {
  factoryCommand,
  jobLine,
  removeFinishedWorktree,
  type FactoryCommand,
  type FactoryWiring,
} from '#spine/cli-run.ts';
import { recover } from '#spine/cli-recover.ts';
import { retroCommand } from '#spine/cli-retro.ts';
import { showScores } from '#spine/cli-scores.ts';
import { describeChecks, overlayFor, overlayWith, setUpProject } from '#spine/cli-setup.ts';
import { dropReport, TRIAGE_COMMANDS } from '#spine/cli-triage.ts';
import { realWiring } from '#spine/cli-wiring.ts';
import { systemClock, type Clock } from '#spine/clock.ts';
import { refuseHeld } from '#spine/cut-off-steps.ts';
import { FactoryError } from '#spine/errors.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { initProject } from '#spine/init.ts';
import { serializeJob } from '#spine/job-file.ts';
import { JobFolder } from '#spine/job-folder.ts';
import type { JobObserver } from '#spine/job-observer.ts';
import { isJiraKey, type IssueRef } from '#spine/job.ts';
import {
  endWhenGone,
  PANEL_COMMANDS,
  PANEL_WORD,
  panelSide,
  type PanelSide,
} from '#spine/panel-channel.ts';
import { Spine } from '#spine/spine.ts';
import { endNow, stopHandler } from '#spine/stop-signals.ts';
import type { FactoryEvent } from '#spine/transitions.ts';

export interface CliIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /**
   * Both stdin and stdout are terminals. This catches a script or an agent's plain shell
   * running a human command by mistake; it is not a security boundary (a pseudo-terminal
   * fakes it). The pack's stage guard refuses these commands for agents.
   */
  readonly interactive: boolean;
  readonly cwd: string;
  readonly clock?: Clock;
  /** The adapters for `run`, `login` and `auth`; the entry passes the real ones. */
  readonly wiring?: FactoryWiring;
}

export const USAGE = `Usage: xype-factory <command> [--root <dir>]

  setup                        get the project ready for its first job (human)
  init                         give the project its .factory/ overlay from the pack
  auth                         show whether claude is found and how it is signed in
  login                        sign in to Claude in this terminal (Anthropic's own flow)
  github-login                 sign in to GitHub on its own page, with a short code
  models                       show the model each step uses
  set-model <step>=<model>     choose the model of a step, or of all, from the next run on;
                               <step>=default goes back to the project's (human)
  run <id>                     run a job until it needs you (asks first; uses your Claude plan)
  create <issue>               start a job for GitHub issue <issue> (open, labelled factory,
                               opened by someone who can write to the repository), or for a
                               Jira ticket like ABC-12, once you have read it (human)
  tickets                      list the Jira tickets that wait, the most important first
  connect-jira                 sign in to Jira with your own account and name its project (human)
  jira-sync                    bring the tickets of this project's jobs up to date now (human)
  disconnect-jira              delete your sign-in to Jira from this machine (human)
  watch                        run new factory issues up to spec approval, at most 5 (asks first)
  explore                      look for problems at the test deployment and propose issues
                               (asks before it starts and before it creates any)
  allow-unattended-explore     let explore-unattended create issues without asking (human)
  explore-unattended           explore without questions, for a schedule you make by hand
  triage                       put new reports into one form: real or not, seen before, security
                               (asks before it starts; changes no ticket) (human)
  reports                      show the sorted reports, those about security first
  report                       add a report yourself: what somebody told you (human)
  drop-report <ref>            delete a report you added (human)
  show <id>                    print a job
  list                         list jobs
  hub                          show whether jobs are reported to the hub, and send what waits
  scores                       how well the factory works here, from its own jobs
  retro                        propose changes to the factory from its own jobs, as issues
                               (asks before it starts and before each issue)
  approve-spec <id>            read and approve the spec (human, interactive terminal only)
  request-spec-changes <id>    send the spec, or a pull request that waits, back (human)
  check-preview <id>           check the pull request in a browser where it is deployed, before
                               you merge it (human; needs verify.preview in the config)
  merge <id>                   merge the job's pull request and record it (human)
  mark-merged <id>             record the merge once GitHub has it (human); then run <id>
                               checks the deployed change in a browser
  finish-unverified <id>       close merged work whose criteria are not all proven (human)
  save-test-account            keep a test account for the browser checks (human)
  forget-test-account          delete it from this machine (human)
  recover <id>                 make a job ready again whose run was cut off (human)
  allow-more <id>              let a job that used up its limits go on (human)
  check-again <id>             run failed checks again without a new build (human)
  resume <id>                  resume a job that needs a human, or answer intake (human)
  cancel <id>                  stop a job (human)
`;

const HUMAN_COMMANDS: Readonly<Record<string, FactoryEvent>> = {
  'mark-merged': { type: 'merge.done' },
  resume: { type: 'resume' },
  cancel: { type: 'cancel' },
};

const NO_ARGUMENT = new Set([
  'list',
  'scores',
  'init',
  'setup',
  'auth',
  'login',
  'github-login',
  'models',
  'watch',
  'hub',
  'retro',
  ...EXPLORE_COMMANDS,
  ...ACCOUNT_COMMANDS,
  ...JIRA_COMMANDS.keys(),
  ...TRIAGE_COMMANDS.keys(),
  'jira-sync',
]);

class UsageError extends Error {}

interface Parsed {
  readonly command: string;
  readonly arg: string | undefined;
  readonly root: string | undefined;
}

function parse(argv: readonly string[]): Parsed {
  const rest = [...argv];
  let root: string | undefined;
  const at = rest.indexOf('--root');
  if (at !== -1) {
    root = rest[at + 1];
    if (root === undefined || root.startsWith('--')) throw new UsageError('--root needs a folder');
    rest.splice(at, 2);
  }
  const flag = rest.find((word) => word.startsWith('-') && !/^-?[0-9]/.test(word));
  if (flag !== undefined) throw new UsageError(`unknown option ${JSON.stringify(flag)}`);
  if (root === '') throw new UsageError('--root needs a folder');
  const [command, arg, ...extra] = rest;
  if (command === undefined) throw new UsageError('missing command');
  const arity = NO_ARGUMENT.has(command) ? 0 : 1;
  if (extra.length > 0 || (arg !== undefined) !== (arity === 1)) {
    throw new UsageError(`wrong arguments for ${JSON.stringify(command)}`);
  }
  return { command, arg, root };
}

function required(arg: string | undefined, what: string): string {
  if (arg === undefined) throw new UsageError(`missing ${what}`);
  return arg;
}

function issueRef(arg: string | undefined): IssueRef {
  const text = required(arg, '<issue>');
  if (/^[1-9][0-9]{0,9}$/.test(text)) return Number(text);
  const key = text.toUpperCase();
  if (isJiraKey(key)) return key;
  throw new UsageError('<issue> must be a positive number, or a Jira key like ABC-12');
}

async function run(spine: Spine, parsed: Parsed, io: CliIo, root: string): Promise<number> {
  const { command, arg } = parsed;
  if (command === 'init') {
    const detected = await overlayFor(root);
    const written = await initProject(root, overlayWith(detected.files));
    [...written, ...describeChecks(detected)].forEach((line) => {
      io.out(line);
    });
    return 0;
  }
  if (io.wiring !== undefined) {
    const { out, interactive, wiring } = io;
    const clock = io.clock ?? systemClock;
    const code = await wired(parsed, { spine, root, clock, out, interactive, wiring });
    if (code !== undefined) return code;
  }
  const event = Object.hasOwn(HUMAN_COMMANDS, command) ? HUMAN_COMMANDS[command] : undefined;
  if (event !== undefined) {
    if (!io.interactive) {
      throw new FactoryError(`${command} needs a person at an interactive terminal`);
    }
    const job = await spine.decide(required(arg, '<id>'), event);
    if (io.wiring !== undefined) await removeFinishedWorktree(job, root, io.wiring);
    io.out(jobLine(job));
    return 0;
  }
  if (command === 'scores') await showScores(new JobFolder(root), await spine.list(), io.out);
  else await jobCommand(spine, parsed, io);
  return 0;
}

/** A person decides nothing on a record that may be forged, but may always cancel. */
const NEEDS_CLEAN_RECORD = new Set([
  'approve-spec',
  'request-spec-changes',
  'resume',
  'allow-more',
  'check-again',
  'check-preview',
  'merge',
  'mark-merged',
]);

/** What ends a job; possible whatever stands in the way of going on with it. */
const ENDS_JOB = new Set(['cancel', 'finish-unverified']);

const CHANGES_JOBS = new Set([
  ...NEEDS_CLEAN_RECORD,
  ...ENDS_JOB,
  'create',
  'run',
  'watch',
  'setup',
  'set-model',
  'retro',
  // They change none, but use the same guard and plan as a job.
  ...EXPLORE_COMMANDS,
  'triage',
  'save-test-account',
  'connect-jira',
]);

/** What the hub hears of; `recover` changes no job, but notes that a run was cut off. */
const REPORTS = new Set([...CHANGES_JOBS, 'recover']);

/** Before a command that changes jobs. */
async function refuseUnsafe({ command, arg }: Parsed, wiring: FactoryCommand): Promise<void> {
  await refuseUnsafeStart(wiring, { endsJob: ENDS_JOB.has(command) });
  if (arg !== undefined && NEEDS_CLEAN_RECORD.has(command)) {
    await refuseHeld(new JobFolder(wiring.root), arg, await wiring.spine.list());
  }
}

/** Commands about the whole project, without an argument. */
const PROJECT_COMMANDS: ReadonlyMap<string, (command: FactoryCommand) => Promise<number>> = new Map(
  [
    ['watch', watchIssues],
    ['hub', hubStatus],
    ['setup', setUpProject],
    ['retro', retroCommand],
    ...JIRA_COMMANDS,
    ...TRIAGE_COMMANDS,
    ['jira-sync', syncTickets],
  ],
);

async function create(issue: IssueRef, command: FactoryCommand): Promise<number> {
  const job = await createFromIssue(issue, command);
  if (job !== undefined) command.out(jobLine(job));
  return 0;
}

/** Commands about one issue or one report. */
function aboutOne({ command, arg }: Parsed, wiring: FactoryCommand): Promise<number> | undefined {
  if (command === 'create') return create(issueRef(arg), wiring);
  if (command === 'drop-report') return dropReport(required(arg, '<ref>'), wiring);
  return undefined;
}

/** The commands that need the real adapters; undefined for the others. */
async function wired(parsed: Parsed, wiring: FactoryCommand): Promise<number | undefined> {
  const { command, arg } = parsed;
  // Before the check below, which refuses while the lock it removes is there.
  if (command === 'recover') return recover(required(arg, '<id>'), wiring);
  if (CHANGES_JOBS.has(command)) await refuseUnsafe(parsed, wiring);
  const other =
    (await aboutOne(parsed, wiring)) ??
    (await PROJECT_COMMANDS.get(command)?.(wiring)) ??
    (await exploreCommand(command, wiring)) ??
    (await previewCommand(command, arg, wiring));
  if (other !== undefined) return other;
  return (await decideWithText(command, arg ?? '', wiring)) ?? factoryCommand(command, arg, wiring);
}

async function jobCommand(spine: Spine, { command, arg }: Parsed, io: CliIo): Promise<void> {
  if (command === 'create') io.out(jobLine(await spine.create(issueRef(arg))));
  else if (command === 'show') io.out(serializeJob(await spine.get(required(arg, '<id>'))));
  else if (command === 'list')
    (await spine.list()).forEach((job) => {
      io.out(jobLine(job));
    });
  else throw new UsageError(`unknown command ${JSON.stringify(command)}`);
}

/** What follows a command that may have moved a job, also one that failed on the way. */
async function afterwards(
  about: string | undefined,
  { wiring, clock = systemClock, out, interactive }: CliIo,
  { spine, root, observer }: { spine: Spine; root: string; observer: JobObserver },
): Promise<void> {
  if (wiring === undefined) return;
  await followTickets({ spine, root, clock, out, interactive, wiring }, about, observer);
}

/** Runs one CLI command; returns the exit code (0 ok, 1 refused or invalid, 2 usage). */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    const root = resolve(io.cwd, parsed.root ?? '.');
    const hub = await hubReporting(root, REPORTS.has(parsed.command) ? io.wiring : undefined);
    const spine = new Spine(new FsJobStore(root), io.clock ?? systemClock, hub.observer);
    // A command that was refused was about no job.
    let about: string | undefined;
    try {
      const code = await run(spine, parsed, io, root);
      if (code === 0 && parsed.command !== 'create') about = parsed.arg;
      return code;
    } finally {
      if (REPORTS.has(parsed.command)) {
        await afterwards(about, io, { spine, root, observer: hub.observer });
      }
      // The command is over; what the hub does not take now waits for the next one.
      await hub.finish();
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`${error.message}\n\n${USAGE}`);
      return 2;
    }
    if (error instanceof FactoryError) {
      io.err(error.message);
      return 1;
    }
    throw error;
  }
}

/** The IDE at the other end; undefined, with the reason said, when nobody is there. */
function openPanel(stop: () => void, say: (text: string) => void): PanelSide | undefined {
  try {
    const panel = panelSide(process, stop);
    endWhenGone(process, endNow);
    return panel;
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    say(error.message);
    return undefined;
  }
}

/** The command line as a program: in a terminal, or started by the IDE's panel. */
async function program(words: readonly string[]): Promise<number> {
  const stop = new AbortController();
  let say = (text: string): void => {
    process.stderr.write(`${text}\n`);
  };
  // The first Ctrl+C or SIGTERM stops the running stage: no claude keeps running on the
  // user's plan.
  const onSignal = stopHandler({
    abort: () => {
      stop.abort();
    },
    say: (text) => {
      say(text);
    },
    end: endNow,
    now: () => performance.now(),
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, onSignal);
  const byPanel = words[0] === PANEL_WORD;
  const wiring = realWiring(process.env, stop.signal, !byPanel);
  const cwd = process.cwd();
  if (!byPanel) {
    const out = (text: string): boolean => process.stdout.write(`${text}\n`);
    const interactive = process.stdin.isTTY && process.stdout.isTTY;
    return main(words, { out, err: say, interactive, cwd, wiring });
  }
  if (!PANEL_COMMANDS.has(words[1] ?? '')) {
    say(`${PANEL_WORD} is only for ${[...PANEL_COMMANDS].join(', ')}`);
    return 2;
  }
  const panel = openPanel(onSignal, say);
  if (panel === undefined) return 2;
  say = panel.say;
  const asked = { ...wiring, ...panel.questions, showCode: panel.showCode, show: panel.show };
  try {
    return await main(words.slice(1), {
      out: say,
      err: say,
      interactive: true,
      cwd,
      wiring: asked,
    });
  } finally {
    await panel.finish();
  }
}

if (import.meta.main) process.exitCode = await program(process.argv.slice(2));
