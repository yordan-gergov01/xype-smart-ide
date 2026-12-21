import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

import { STAGE_GUARD_HOOK } from 'factory-pack';
import { createInterface } from 'node:readline/promises';

import { ClaudeCliAuth, findClaude, startLogin } from '#spine/claude-auth.ts';
import { ClaudeProcessRunner } from '#spine/claude-process-runner.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { GateRefusedError, GitError, IssueSourceError } from '#spine/errors.ts';
import { envValue, findProgram, pathDirs, type Env } from '#spine/find-program.ts';
import type { GateRunner } from '#spine/gate.ts';
import { GhIssueSource } from '#spine/gh-issue-source.ts';
import { gitValue } from '#spine/git.ts';
import { githubRepo, type IssueSource } from '#spine/issues.ts';
import { ShellGate } from '#spine/shell-gate.ts';

/** `/bin/sh`, or on Windows Git for Windows' `sh.exe` from an absolute `PATH` entry. */
export function findShell(env: Env, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return '/bin/sh';
  const programs = envValue(env, 'PROGRAMFILES');
  const git = programs === undefined ? [] : [join(programs, 'Git', 'bin')];
  return findProgram('sh.exe', [...pathDirs(env), ...git]);
}

/** A gate that refuses to start when no shell was found, so `run` fails at the gate only. */
function shellGate(env: Env): GateRunner {
  const shell = findShell(env, process.platform);
  if (shell !== undefined) return new ShellGate({ shell: { file: shell, args: [] }, env });
  return {
    run: () =>
      Promise.reject(new GateRefusedError('no sh was found to run checks.sh (install Git)')),
  };
}

/**
 * User-level files a stage's shell could change to reach later stages or the person's own
 * sessions: the stage guard itself, Claude Code's user settings (never credentials), and
 * the user's git config. Hashed only.
 */
function watchedFiles(env: Env, home: string): ReadonlyMap<string, string> {
  const claude = envValue(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude');
  const xdg = envValue(env, 'XDG_CONFIG_HOME') ?? join(home, '.config');
  return new Map([
    ['pack/hooks', dirname(STAGE_GUARD_HOOK)],
    ['user/claude-settings', join(claude, 'settings.json')],
    ['user/gitconfig', join(home, '.gitconfig')],
    ['user/git', join(xdg, 'git')],
  ]);
}

const WATCH_EVERY_MS = 60_000;

/**
 * GitHub through `gh` (by absolute path) for the repository the project's `origin` names
 * on github.com; anything else has no issue source yet.
 */
async function githubIssues(env: Env, root: string): Promise<IssueSource> {
  const gh = findProgram(process.platform === 'win32' ? 'gh.exe' : 'gh', pathDirs(env));
  if (gh === undefined) {
    throw new IssueSourceError('gh was not found: install GitHub CLI and run `gh auth login`');
  }
  let remote: string;
  try {
    remote = await gitValue(root, ['remote', 'get-url', 'origin']);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw new IssueSourceError('the project has no origin remote');
  }
  const repo = githubRepo(remote);
  if (repo === undefined) {
    throw new IssueSourceError("the project's origin is not a github.com repository");
  }
  return new GhIssueSource({ executable: { file: gh, args: [] }, repo, env });
}

/** Asks in the terminal; Ctrl+C at the prompt answers no. */
async function askYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const stop = new AbortController();
  rl.on('SIGINT', () => {
    stop.abort();
  });
  try {
    const answer = await rl.question(question, { signal: stop.signal });
    return /^y(es)?$/i.test(answer.trim());
  } catch {
    return false;
  } finally {
    rl.close();
  }
}

/** The real adapters, built only by the CLI's entry (the composition root). */
export function realWiring(env: Env, signal: AbortSignal): FactoryWiring {
  const home = homedir();
  let file: string | undefined;
  try {
    file = findClaude({ env, home, platform: process.platform });
  } catch {
    // A bad XYPE_CLAUDE_PATH must not break commands that never start claude.
    file = undefined;
  }
  const executable = file === undefined ? undefined : { file, args: [] };
  const named = env.XYPE_HOME;
  return {
    claude:
      executable === undefined
        ? undefined
        : {
            auth: new ClaudeCliAuth(executable, env),
            runner: new ClaudeProcessRunner({ executable, env }),
          },
    gate: shellGate(env),
    xypeHome: named !== undefined && isAbsolute(named) ? named : join(home, '.xype'),
    login: () => (executable === undefined ? Promise.resolve(1) : startLogin(executable, env)),
    confirm: askYesNo,
    signal,
    watch: watchedFiles(env, home),
    // The builder's prompt and the gate loop arrive in slice 4.3; until then a real run
    // stops at build (security review of slice 4.0b).
    stopBefore: 'build',
    issues: (root) => githubIssues(env, root),
    watchEvery: WATCH_EVERY_MS,
  };
}
