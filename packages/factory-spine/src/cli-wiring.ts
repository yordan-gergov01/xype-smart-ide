import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';

import { ClaudeCliAuth, findClaude, startLogin } from '#spine/claude-auth.ts';
import { ClaudeProcessRunner } from '#spine/claude-process-runner.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { GateRefusedError } from '#spine/errors.ts';
import { envValue, findProgram, pathDirs, type Env } from '#spine/find-program.ts';
import type { GateRunner } from '#spine/gate.ts';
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
    realRuns: false,
  };
}
