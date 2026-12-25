import type { ChildProcess } from 'node:child_process';
import { delimiter, isAbsolute } from 'node:path';

import type { Executable } from '#spine/claude-process-runner.ts';
import { GateAbortedError, GateRefusedError } from '#spine/errors.ts';
import {
  checkGateRun,
  MAX_GATE_LOG_CHARS,
  type GateResult,
  type GateRun,
  type GateRunner,
} from '#spine/gate.ts';
import { openProcessGroup, type Program } from '#spine/process-group.ts';
import { killTree } from '#spine/process-tree.ts';

export interface ShellGateOptions {
  /** The shell that runs `checks.sh`, by absolute path (Git Bash's `sh.exe` on Windows). */
  readonly shell: Executable;
  /** The environment to pick allowed variables from. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** How long a stopped process may take to end before it is killed outright. */
  readonly graceMs?: number;
}

/**
 * The only variables the checks get. The gate runs code the builder wrote, outside the
 * stage guard, so sign-in, GitHub and provider tokens in the environment never reach it.
 * Proxy variables are left out on purpose (they may carry credentials). Files the user
 * can read (credential files, keyrings) stay reachable until a sandbox exists.
 */
export const GATE_VARIABLES: readonly string[] = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'TEMP',
  'TMP',
  'TMPDIR',
  'SYSTEMROOT',
  'WINDIR',
  'PATHEXT',
  'COMSPEC',
  'APPDATA',
  'LOCALAPPDATA',
  'LANG',
  'LC_ALL',
  'SYSTEMDRIVE',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'PROGRAMDATA',
  'COMMONPROGRAMFILES',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'REQUESTS_CA_BUNDLE',
];

/**
 * Where a language's own tools are installed or keep their caches. `CARGO_HOME` can also
 * hold a registry sign-in, like the default folders under `HOME`, which stay reachable.
 */
const TOOL_FOLDERS: readonly string[] = [
  'JAVA_HOME',
  'GOPATH',
  'GOROOT',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'DOTNET_ROOT',
  'ANDROID_HOME',
  'GEM_HOME',
];

const areFolders = (value: string): boolean =>
  value.split(delimiter).every((part) => isAbsolute(part));

/** The allowed variables of `env`; everything else stays behind. */
export function allowedEnv(env: ShellGateOptions['env']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && GATE_VARIABLES.includes(name.toUpperCase())) out[name] = value;
  }
  return out;
}

/** The same with the folders of the project's tools, which only the checks need. */
function gateEnv(env: ShellGateOptions['env']): Record<string, string> {
  const out: Record<string, string> = { CI: 'true', ...allowedEnv(env) };
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && TOOL_FOLDERS.includes(name.toUpperCase()) && areFolders(value)) {
      out[name] = value;
    }
  }
  return out;
}

/** The real adapter: `<shell> <checks.sh>` in the worktree, with a timeout. */
export class ShellGate implements GateRunner {
  readonly #shell: Executable;
  readonly #env: Record<string, string>;
  readonly #graceMs: number;

  constructor(options: ShellGateOptions) {
    if (!isAbsolute(options.shell.file)) {
      throw new GateRefusedError('the shell must be given as an absolute path');
    }
    this.#shell = options.shell;
    this.#env = gateEnv(options.env);
    this.#graceMs = options.graceMs ?? 3000;
  }

  async run(gate: GateRun, signal: AbortSignal): Promise<GateResult> {
    await checkGateRun(gate);
    const program = {
      file: this.#shell.file,
      args: [...this.#shell.args, gate.checksFile],
      cwd: gate.cwd,
      env: { ...this.#env, XYPE_BASE_SHA: gate.baseSha, XYPE_RULE_BAND: gate.band },
    };
    const limits = { timeoutMs: gate.timeoutMs, graceMs: this.#graceMs };
    const { exitCode, timedOut, aborted, log, durationMs } = await runToEnd(
      program,
      limits,
      signal,
    );
    if (aborted) throw new GateAbortedError('the gate was stopped');
    return { passed: exitCode === 0 && !timedOut, exitCode, timedOut, durationMs, log };
  }
}

/** Runs one program and everything it starts until it ends, times out or is stopped. */
export async function runToEnd(
  program: Program,
  { timeoutMs, graceMs }: { readonly timeoutMs: number; readonly graceMs: number },
  signal: AbortSignal,
): Promise<Ending & { readonly durationMs: number }> {
  const group = await openProcessGroup();
  try {
    if (signal.aborted) {
      return { exitCode: null, timedOut: false, aborted: true, log: '', durationMs: 0 };
    }
    const started = Date.now();
    const child = await group.start(program);
    const ending = await new GateWatch(child, graceMs).until(timeoutMs, signal);
    return { ...ending, durationMs: Date.now() - started };
  } finally {
    await group.end();
  }
}

export interface Ending {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  readonly log: string;
}

/** Follows one process until it ends, times out or is stopped. */
class GateWatch {
  readonly #child: ChildProcess;
  readonly #graceMs: number;
  readonly #timers: NodeJS.Timeout[] = [];
  #log = '';
  #timedOut = false;
  #aborted = false;

  constructor(child: ChildProcess, graceMs: number) {
    this.#child = child;
    this.#graceMs = graceMs;
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding('utf8').on('data', (chunk: string) => {
        this.#log = (this.#log + chunk).slice(-MAX_GATE_LOG_CHARS);
      });
    }
  }

  async until(timeoutMs: number, signal: AbortSignal): Promise<Ending> {
    const onAbort = (): void => {
      this.#aborted = true;
      this.#stop();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    this.#later(timeoutMs, () => {
      this.#timedOut = true;
      this.#stop();
    });
    try {
      const ended = this.#ended();
      // Stopped while the shell started: no event comes for that any more.
      if (signal.aborted) onAbort();
      const exitCode = await ended;
      return { exitCode, timedOut: this.#timedOut, aborted: this.#aborted, log: this.#log };
    } finally {
      signal.removeEventListener('abort', onAbort);
      for (const timer of this.#timers.splice(0)) clearTimeout(timer);
    }
  }

  #stop(): void {
    killTree(this.#child, false);
    this.#later(this.#graceMs, () => {
      killTree(this.#child, true);
    });
  }

  #later(ms: number, work: () => void): void {
    this.#timers.push(setTimeout(work, ms).unref());
  }

  /** Settles on `close`, or shortly after `exit` when a leftover child holds the output. */
  #ended(): Promise<number | null> {
    return new Promise((done) => {
      const child = this.#child;
      child.once('error', (error) => {
        this.#log = `${this.#log}\nthe program could not start (${error.name})`.slice(
          -MAX_GATE_LOG_CHARS,
        );
        done(null);
      });
      child.once('close', (exitCode) => {
        done(exitCode);
      });
      child.once('exit', (exitCode) => {
        this.#later(this.#graceMs, () => {
          killTree(child, true);
          done(exitCode);
        });
      });
    });
  }
}
