import type { ChildProcess } from 'node:child_process';
import { basename, isAbsolute } from 'node:path';

import { CLAUDE, PROGRAMS } from 'xype-config';

import { PackError, stageGuard } from 'factory-pack';

import { RunnerAbortedError, RunnerError, RunnerRefusedError } from '#spine/errors.ts';
import { codeOf } from '#spine/fs-paths.ts';
import { HUB_VARIABLES } from '#spine/hub-settings.ts';
import { openProcessGroup } from '#spine/process-group.ts';
import { killTree } from '#spine/process-tree.ts';
import { LineSplitter } from '#spine/line-splitter.ts';
import {
  checkStageRun,
  claudeArgs,
  type ClaudeRunner,
  type OnBusy,
  type OnTool,
  type StageResult,
  type StageRun,
} from '#spine/runner.ts';
import { SessionReader, type SessionOptions } from '#spine/stream-json.ts';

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
 * (`CLAUDE_CODE_OAUTH_TOKEN`) is passed through unread.
 */
export const BILLING_VARIABLES: readonly RegExp[] = [
  /^ANTHROPIC_/,
  /^CLAUDE_CODE_USE_/,
  /^AWS_BEARER_TOKEN_BEDROCK$/,
];

/**
 * Code-host credentials in the person's environment (for `gh` and git): agents never push
 * or call GitHub (the spine does, slice 4.5), so no `claude` the spine starts gets them.
 */
export const CODE_HOST_VARIABLES: readonly RegExp[] = [
  /^GH_TOKEN$/,
  /^GITHUB_TOKEN$/,
  /^GH_ENTERPRISE_TOKEN$/,
  /^GITHUB_ENTERPRISE_TOKEN$/,
];

/**
 * Names that say they hold a sign-in to something else (`NPM_TOKEN`, `AWS_SECRET_ACCESS_KEY`):
 * agents read text from outside and run commands, and none of their work needs one. Claude
 * Code's own variables are not among them.
 */
export const SIGN_IN_VARIABLES =
  /^(?!CLAUDE_).*(?:TOKEN(?!S)|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|(?:API|ACCESS|PRIVATE|SIGNING|ENCRYPTION)_?KEY|(?:DATABASE|REDIS|MONGO\w*|POSTGRES\w*|SENTRY)_(?:URL|URI|DSN)|CONNECTION_?STRING|_PWD$|_PAT$)/;

const WITHHELD = [...BILLING_VARIABLES, ...CODE_HOST_VARIABLES, HUB_VARIABLES, SIGN_IN_VARIABLES];

/** `env` without billing variables and without credentials for anything but Claude itself: what every `claude` gets. */
export function childEnv(env: ClaudeProcessRunnerOptions['env']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    const upper = name.toUpperCase();
    if (value !== undefined && !WITHHELD.some((rule) => rule.test(upper))) {
      out[name] = value;
    }
  }
  // Windows looks for a program in the working folder first, where an agent can put one.
  if (process.platform === 'win32') out.NoDefaultCurrentDirectoryInExePath = '1';
  return out;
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
    this.#graceMs = options.graceMs ?? CLAUDE.graceMs;
  }

  async run(
    stage: StageRun,
    signal: AbortSignal,
    onTool?: OnTool,
    onBusy?: OnBusy,
  ): Promise<StageResult> {
    const args = [...this.#executable.args, ...claudeArgs(stage, guardFor(stage))];
    const group = await openProcessGroup();
    try {
      if (signal.aborted) throw new RunnerAbortedError('the stage run was stopped before it began');
      const { file } = this.#executable;
      const child = await group.start({ file, args, cwd: stage.cwd, env: this.#env });
      return await new Watch(child, signal, {
        graceMs: this.#graceMs,
        boxed: stage.box !== undefined,
        onTool,
        onBusy,
      }).result();
    } finally {
      await group.end();
    }
  }
}

/** Follows one `claude` process until it has a result, fails, or is stopped. */
class Watch {
  readonly #child: ChildProcess;
  readonly #signal: AbortSignal;
  readonly #graceMs: number;
  readonly #reader: SessionReader;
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

  constructor(
    child: ChildProcess,
    signal: AbortSignal,
    { graceMs, ...session }: SessionOptions & { readonly graceMs: number },
  ) {
    this.#reader = new SessionReader(session);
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
      const ended = this.#ended();
      // Stopped while the process started: no event comes for that any more.
      if (this.#signal.aborted) onAbort();
      const ending = await ended;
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
      this.#stderr = (this.#stderr + chunk).slice(-PROGRAMS.stderrTail);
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
        this.#failure ??= new RunnerError(
          `claude could not start (${codeOf(error) ?? error.name})`,
        );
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
