import { spawn, type ChildProcess } from 'node:child_process';
import { basename, isAbsolute, join } from 'node:path';

import { PackError, stageGuard } from 'factory-pack';

import { RunnerAbortedError, RunnerError, RunnerRefusedError } from '#spine/errors.ts';
import { LineSplitter } from '#spine/line-splitter.ts';
import {
  checkStageRun,
  claudeArgs,
  type ClaudeRunner,
  type StageResult,
  type StageRun,
} from '#spine/runner.ts';
import { SessionReader } from '#spine/stream-json.ts';

/** What to start: the user's `claude`, or `node fake-claude.mjs` in tests. */
export interface Executable {
  /** An absolute path, so a `claude` file inside the worktree is never picked up. */
  readonly file: string;
  readonly args: readonly string[];
}

export interface ClaudeProcessRunnerOptions {
  /** No default on purpose: only a composition root names the real `claude`. */
  readonly executable: Executable;
  /** The environment to start from; billing variables are removed from it. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** How long a process may take to end after a stop before it is killed outright. */
  readonly graceMs?: number;
}

/**
 * Names of variables that would switch Claude Code to API-key or cloud-provider billing,
 * or point it at another endpoint. The child never gets them, so a run uses the user's
 * own sign-in; XYPE never reads their values. A user's own sign-in token
 * (`CLAUDE_CODE_OAUTH_TOKEN`) is passed through unread, like every other variable.
 */
export const BILLING_VARIABLES: readonly RegExp[] = [
  /^ANTHROPIC_/,
  /^CLAUDE_CODE_USE_/,
  /^AWS_BEARER_TOKEN_BEDROCK$/,
];

const STDERR_TAIL = 4096;

function childEnv(env: ClaudeProcessRunnerOptions['env']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    const upper = name.toUpperCase();
    if (value !== undefined && !BILLING_VARIABLES.some((rule) => rule.test(upper))) {
      out[name] = value;
    }
  }
  return out;
}

/** Ends the process and everything it started (tools, hooks, MCP servers). */
function killTree(child: ChildProcess, force: boolean): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    // Once the process has ended its id may already belong to another program, so a
    // dead id is never sent to taskkill. taskkill /F has no gentle first step.
    if (child.exitCode !== null || child.signalCode !== null) return;
    const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    spawn(taskkill, ['/T', '/F', '/PID', String(child.pid)], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => {
      child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }
}

/** Built here for each run, never passed in, so no caller can run a stage without it. */
function guardFor(stage: StageRun): ReturnType<typeof stageGuard> {
  checkStageRun(stage);
  try {
    return stageGuard({ worktree: stage.cwd });
  } catch (error) {
    if (error instanceof PackError)
      throw new RunnerRefusedError(`stage run refused: ${error.message}`);
    throw error;
  }
}

/** The real adapter: spawns `claude -p --output-format stream-json --verbose` per stage. */
export class ClaudeProcessRunner implements ClaudeRunner {
  readonly #executable: Executable;
  readonly #env: Record<string, string>;
  readonly #graceMs: number;

  constructor(options: ClaudeProcessRunnerOptions) {
    const { file } = options.executable;
    if (!isAbsolute(file)) {
      throw new RunnerRefusedError('the claude executable must be given as an absolute path');
    }
    if (/\.(cmd|bat)$/i.test(basename(file))) {
      throw new RunnerRefusedError('a .cmd or .bat launcher needs a shell; use its node entry');
    }
    this.#executable = options.executable;
    this.#env = childEnv(options.env);
    this.#graceMs = options.graceMs ?? 3000;
  }

  async run(stage: StageRun, signal: AbortSignal): Promise<StageResult> {
    const args = [...this.#executable.args, ...claudeArgs(stage, guardFor(stage))];
    if (signal.aborted) throw new RunnerAbortedError('the stage run was stopped before it began');
    const child = spawn(this.#executable.file, args, {
      cwd: stage.cwd,
      env: this.#env,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    return new Watch(child, signal, this.#graceMs).result();
  }
}

/** Follows one `claude` process until it has a result, fails, or is stopped. */
class Watch {
  readonly #child: ChildProcess;
  readonly #signal: AbortSignal;
  readonly #graceMs: number;
  readonly #reader = new SessionReader();
  readonly #timers: NodeJS.Timeout[] = [];
  #stderr = '';
  #failure: Error | undefined;
  readonly #lines = new LineSplitter((line) => {
    try {
      this.#reader.accept(line);
    } catch (error) {
      this.#stop(error instanceof Error ? error : new RunnerError(String(error)));
    }
  });

  constructor(child: ChildProcess, signal: AbortSignal, graceMs: number) {
    this.#child = child;
    this.#signal = signal;
    this.#graceMs = graceMs;
  }

  async result(): Promise<StageResult> {
    const onAbort = (): void => {
      this.#stop(new RunnerAbortedError('the stage run was stopped'));
    };
    this.#signal.addEventListener('abort', onAbort, { once: true });
    this.#listen();
    try {
      const ending = await this.#ended();
      // A grandchild may hold the pipe open, so `end` never came: read what is buffered.
      this.#lines.end();
      if (this.#failure !== undefined) throw this.#failure;
      const result = this.#reader.result;
      if (result === undefined) {
        throw new RunnerError('claude ended without a result', {
          ...ending,
          stderrTail: this.#stderr,
        });
      }
      return result;
    } finally {
      this.#signal.removeEventListener('abort', onAbort);
      for (const timer of this.#timers.splice(0)) clearTimeout(timer);
    }
  }

  #listen(): void {
    this.#child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      this.#lines.push(chunk);
    });
    this.#child.stdout?.on('end', () => {
      this.#lines.end();
    });
    this.#child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-STDERR_TAIL);
    });
    for (const stream of [this.#child.stdout, this.#child.stderr]) {
      stream?.on('error', (error) => {
        this.#stop(new RunnerError(`claude output failed: ${error.name}`));
      });
    }
  }

  #stop(error: Error): void {
    this.#failure ??= error;
    killTree(this.#child, false);
    this.#later(() => {
      killTree(this.#child, true);
    });
  }

  #later(work: () => void): void {
    this.#timers.push(setTimeout(work, this.#graceMs).unref());
  }

  /**
   * Settles on `close`, or shortly after `exit` when a grandchild still holds the output
   * pipe; then ends whatever is left of the process group.
   */
  #ended(): Promise<{ exitCode: number | null; signal: string | null }> {
    return new Promise((done) => {
      const child = this.#child;
      child.once('error', (error) => {
        this.#failure ??= new RunnerError(`claude could not start (${codeOf(error)})`);
        done({ exitCode: null, signal: null });
      });
      child.once('close', (exitCode, signal) => {
        done({ exitCode, signal });
      });
      child.once('exit', (exitCode, signal) => {
        this.#later(() => {
          killTree(child, true);
          done({ exitCode, signal });
        });
      });
    });
  }
}

function codeOf(error: Error): string {
  return 'code' in error ? String(error.code) : error.name;
}
