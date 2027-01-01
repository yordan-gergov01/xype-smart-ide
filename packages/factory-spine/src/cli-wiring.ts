import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';

import { STAGE_GUARD_HOOK } from 'factory-pack';
import { WATCH } from 'xype-config';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

import { BoxGate } from '#spine/box/box-gate.ts';
import { BOX_PROGRAM, DockerBoxes } from '#spine/box/docker-boxes.ts';
import { ClaudeCliAuth, findClaude, startLogin } from '#spine/claude-auth.ts';
import { ClaudeCliModels } from '#spine/claude-models.ts';
import { ClaudeProcessRunner } from '#spine/claude-process-runner.ts';
import type { BrowserChecker, BrowserExplorer } from '#spine/browser-checker.ts';
import type { CodeHost } from '#spine/code-host.ts';
import { hubAccess } from '#spine/cli-hub.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import {
  BrowserCheckError,
  CodeHostError,
  GitError,
  InboundSourceError,
  FactoryError,
} from '#spine/errors.ts';
import { envValue, findProgram, pathDirs, type Env } from '#spine/find-program.ts';
import { NO_GH, type GhOptions } from '#spine/gh-cli.ts';
import { GhCodeHost } from '#spine/gh-code-host.ts';
import { GhAccess } from '#spine/gh-login.ts';
import { GhIssueSource } from '#spine/gh-issue-source.ts';
import { GhProposalHost } from '#spine/gh-proposal-host.ts';
import type { ProposalHost } from '#spine/proposal-host.ts';
import { gitValue } from '#spine/git.ts';
import type { JiraAccess } from '#spine/cli-jira.ts';
import { githubRepo } from '#spine/github-repo.ts';
import { JiraBoard } from '#spine/jira-board.ts';
import { JiraTicketSource } from '#spine/jira-ticket-source.ts';
import type { IssueSource } from '#spine/issues.ts';
import { withoutHub } from '#spine/hub-settings.ts';
import { BROWSER_PROGRAM, findBrowser, PlaywrightChecker } from '#spine/playwright-checker.ts';
import { STEP_FILES } from '#spine/process-group.ts';
import { noAccountStore } from '#spine/test-account.ts';
import { CREDENTIAL_SCRIPT, WindowsAccountStore } from '#spine/windows-account-store.ts';

/** A checker that refuses to start when no browser was found, so only `verify` needs one. */
function browserChecker(env: Env): BrowserChecker & BrowserExplorer {
  const browser = findBrowser(env, process.platform);
  if (browser !== undefined) return new PlaywrightChecker({ browser, env });
  const missing = 'no browser was found for the checks (install Microsoft Edge or Google Chrome)';
  const refuse = (): Promise<never> => Promise.reject(new BrowserCheckError(missing));
  return { run: refuse, visit: refuse };
}

/**
 * Files a stage's shell could change to reach later stages or the person's own sessions:
 * the pack with its stage guard and, as the IDE ships it (ADR-0050), the command line, the
 * extension and its Node.js around it; Claude Code's user settings (never credentials); and
 * the user's git config. Hashed only; what does not exist is left out.
 */
function watchedFiles(env: Env, home: string): ReadonlyMap<string, string> {
  const claude = envValue(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude');
  const xdg = envValue(env, 'XDG_CONFIG_HOME') ?? join(home, '.config');
  const pack = dirname(dirname(STAGE_GUARD_HOOK));
  return new Map([
    ['pack', pack],
    ['spine/browser', BROWSER_PROGRAM],
    ['spine/credential.ps1', CREDENTIAL_SCRIPT],
    ['spine/box-server', BOX_PROGRAM],
    ['panel/extension', join(pack, '..', 'extension.cjs')],
    ['panel/node', join(pack, '..', 'node')],
    ...STEP_FILES.map((file): [string, string] => [`spine/${basename(file)}`, file]),
    ['user/claude-settings', join(claude, 'settings.json')],
    ['user/gitconfig', join(home, '.gitconfig')],
    ['user/git', join(xdg, 'git')],
  ]);
}

const ghProgram = (env: Env): string | undefined =>
  findProgram(process.platform === 'win32' ? 'gh.exe' : 'gh', pathDirs(env));

/**
 * GitHub through `gh` (by absolute path) for the repository the project's `origin` names
 * on github.com; anything else has no issue source or code host yet.
 */
async function github(
  env: Env,
  root: string,
  fail: (message: string) => FactoryError,
): Promise<GhOptions> {
  const gh = ghProgram(env);
  if (gh === undefined) throw fail(NO_GH);
  let remote: string;
  try {
    remote = await gitValue(root, ['remote', 'get-url', 'origin']);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw fail('the project has no origin remote');
  }
  const repo = githubRepo(remote);
  if (repo === undefined) {
    throw fail("the project's origin is not a github.com repository");
  }
  return { executable: { file: gh, args: [] }, repo, env };
}

async function githubIssues(env: Env, root: string): Promise<IssueSource> {
  return new GhIssueSource(await github(env, root, (message) => new InboundSourceError(message)));
}

async function githubProposals(env: Env, root: string): Promise<ProposalHost> {
  return new GhProposalHost(await github(env, root, (message) => new CodeHostError(message)));
}

async function githubHost(env: Env, root: string): Promise<CodeHost> {
  return new GhCodeHost(await github(env, root, (message) => new CodeHostError(message)));
}

export interface Terminal {
  readonly input: NodeJS.ReadableStream;
  readonly output: NodeJS.WritableStream;
}

/**
 * Asks in the terminal and reads lines until `last` says so or the input ends. Ctrl+C is
 * not an answer: the command stops there.
 */
function askLines(
  { input, output }: Terminal,
  question: string,
  last: (line: string) => boolean,
): Promise<string> {
  const rl = createInterface({ input, output });
  const lines: string[] = [];
  return new Promise((done, stop) => {
    rl.on('SIGINT', () => {
      stop(new FactoryError('Stopped.'));
      rl.close();
    });
    rl.on('line', (line) => {
      lines.push(line);
      if (last(line)) rl.close();
    });
    rl.once('close', () => {
      done(lines.join('\n').trim());
    });
    rl.setPrompt(question);
    rl.prompt();
  });
}

/** One line; only `y` or `yes` agrees. */
export async function askYesNo(terminal: Terminal, question: string): Promise<boolean> {
  return /^y(es)?$/i.test(await askLines(terminal, question, () => true));
}

/** Several lines, such as numbered answers, ended by a line with only a dot. */
export async function askText(terminal: Terminal, question: string): Promise<string> {
  const prompt = `${question} (finish with a line that holds only a dot)\n`;
  const text = await askLines(terminal, prompt, (line) => line.trim() === '.');
  return text.replace(/(^|\n)[ \t]*\.$/, '').trim();
}

/** One line as typed. A hidden one has no echo; Ctrl+C and an ended input stop the command. */
export function askLine(
  { input, output }: Terminal,
  question: string,
  hidden: boolean,
): Promise<string> {
  const nowhere = new Writable({
    write: (_chunk, _encoding, done) => {
      done();
    },
  });
  // With `terminal`, readline reads key by key and writes the echo itself: to nowhere.
  const rl = createInterface({ input, output: hidden ? nowhere : output, terminal: true });
  return new Promise((done, stop) => {
    rl.once('line', (line) => {
      done(line);
      rl.close();
    });
    rl.on('SIGINT', () => {
      rl.close();
    });
    rl.once('close', () => {
      if (hidden) output.write('\n');
      // Does nothing after a line.
      stop(new FactoryError('Stopped.'));
    });
    if (hidden) output.write(question);
    rl.setPrompt(hidden ? '' : question);
    rl.prompt();
  });
}

function jiraAccess(): JiraAccess {
  const windows = process.platform === 'win32';
  return {
    accounts: windows ? new WindowsAccountStore('xype-factory/jira/') : noAccountStore(),
    open: (place, account) => new JiraTicketSource({ place, account, fetch }),
    board: (place, account) => new JiraBoard({ place, account, fetch }),
  };
}

/**
 * The real adapters, built only by a composition root: the CLI's entry or the Factory panel.
 * Without a terminal, a sign-in shows itself only in the browser.
 */
export function realWiring(all: Env, signal: AbortSignal, hasTerminal = true): FactoryWiring {
  // Only the hub's adapter sees the hub's variables.
  const env = withoutHub(all);
  const home = homedir();
  const terminal = { input: process.stdin, output: process.stdout };
  let file: string | undefined;
  try {
    file = findClaude({ env, home, platform: process.platform });
  } catch {
    // A bad XYPE_CLAUDE_PATH must not break commands that never start claude.
    file = undefined;
  }
  const executable = file === undefined ? undefined : { file, args: [] };
  const place = { terminal: hasTerminal, signal };
  const gh = ghProgram(env);
  const named = env.XYPE_HOME;
  const xypeHome = named !== undefined && isAbsolute(named) ? named : join(home, '.xype');
  const config = join(xypeHome, 'docker');
  const boxes = new DockerBoxes({ env, home, platform: process.platform, config });
  return {
    claude:
      executable === undefined
        ? undefined
        : {
            auth: new ClaudeCliAuth(executable, env),
            models: new ClaudeCliModels(executable, env),
            runner: new ClaudeProcessRunner({ executable, env }),
          },
    boxes,
    gate: new BoxGate(boxes),
    browser: browserChecker(env),
    xypeHome,
    login: () =>
      executable === undefined ? Promise.resolve(1) : startLogin(executable, env, place),
    github: gh === undefined ? undefined : new GhAccess({ file: gh, args: [] }, env),
    confirm: (question) => askYesNo(terminal, question),
    ask: (question) => askText(terminal, question),
    line: (question, hidden) => askLine(terminal, question, hidden),
    accounts: process.platform === 'win32' ? new WindowsAccountStore() : noAccountStore(),
    signal,
    watch: watchedFiles(env, home),
    issues: (root) => githubIssues(env, root),
    jira: jiraAccess(),
    host: (root) => githubHost(env, root),
    proposals: (root) => githubProposals(env, root),
    watchEvery: WATCH.everyMs,
    hub: hubAccess(all),
  };
}
