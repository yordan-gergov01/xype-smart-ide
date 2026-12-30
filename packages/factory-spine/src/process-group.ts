import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { PROGRAMS } from 'xype-config';

import { RunnerError } from '#spine/errors.ts';
import { endLeftovers } from '#spine/process-tree.ts';

export interface Program {
  /** An absolute path. */
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** Written to its standard input: the only way for a secret, which no other process sees. */
  readonly input?: string;
}

/** Everything one step starts; once `end` resolves, none of it runs. */
export interface ProcessGroup {
  /**
   * Starts the step's program. Attach listeners in the same turn the
   * promise resolves: no event comes before that. One that cannot start emits `error`.
   */
  start(program: Program): Promise<ChildProcess>;
  /** RunnerError when the step could have ended its group itself: its result is not to be trusted. */
  end(): Promise<void>;
}

const HELPER = fileURLToPath(new URL('./job-object.ps1', import.meta.url));
const LAUNCHER = fileURLToPath(new URL('./launch.ts', import.meta.url));
/** Read from disk for every step, so the integrity check watches them. */
export const STEP_FILES: readonly string[] = [HELPER, LAUNCHER];

/** The helper's exit code after it ended the job as asked (job-object.ps1). */
const ENDED_AS_ASKED = 42;

const inputOf = ({ input }: Program): 'ignore' | 'pipe' =>
  input === undefined ? 'ignore' : 'pipe';

function give(child: ChildProcess, { input }: Program): void {
  // One that ended without reading it is judged by its exit code.
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(input);
}

const hasEnded = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null;

/** The launcher, which waits for `go`, starts the program and gives the group its end. */
function launch(program: Program): ChildProcess {
  const { file, args, cwd, env } = program;
  const child = spawn(process.execPath, [LAUNCHER, file, ...args], {
    cwd,
    env,
    stdio: [inputOf(program), 'pipe', 'pipe', 'ipc'],
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  // Until the caller listens; it hears of a launcher that cannot start from the refusal.
  child.on('error', ignore);
  if (child.pid === undefined) throw new RunnerError('the step could not start');
  return child;
}

const ignore = (): void => undefined;

function go(child: ChildProcess, program: Program): ChildProcess {
  child.on('message', (message: { readonly failed: string }) => {
    const error: NodeJS.ErrnoException = new Error('the program could not start');
    error.code = message.failed;
    child.emit('error', error);
  });
  child.send('go', ignore);
  give(child, program);
  return child;
}

/**
 * POSIX: the launcher leads a process group of its own (`detached`), which `end` kills. When
 * the spine dies first, the launcher notices and kills the group itself.
 */
class PosixGroup implements ProcessGroup {
  #child: ChildProcess | undefined;

  start(program: Program): Promise<ChildProcess> {
    this.#child = launch(program);
    return Promise.resolve(go(this.#child, program));
  }

  async end(): Promise<void> {
    if (this.#child !== undefined) await endLeftovers(this.#child);
  }
}

/** Only what PowerShell needs: a stage must not reach the helper through a variable. */
function helperEnv(root: string): Record<string, string> {
  const system = join(root, 'System32');
  const temp = process.env.TEMP ?? join(root, 'Temp');
  return {
    SystemRoot: root,
    windir: root,
    PATH: system,
    PSModulePath: join(system, 'WindowsPowerShell', 'v1.0', 'Modules'),
    TEMP: temp,
    TMP: temp,
  };
}

/** Windows' own PowerShell, by its path in the system folder, with only what it needs. */
export function windowsPowerShell(): {
  readonly file: string;
  readonly env: Record<string, string>;
} {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const file = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return { file, env: helperEnv(root) };
}

/**
 * Windows: a helper process holds a job object that Windows closes, ending all in it, when
 * the helper goes, also when the spine itself dies. The program starts through `launch.ts`,
 * which waits until it is in the job. A process another service starts on the program's
 * request (a scheduled task) is not covered.
 */
class WindowsJob implements ProcessGroup {
  readonly #helper: ChildProcess;
  readonly #lines: Interface;
  #ending: Promise<void> | undefined;

  constructor() {
    const { file: shell, env } = windowsPowerShell();
    const flags = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER];
    this.#helper = spawn(shell, flags, {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      env,
    });
    this.#helper.on('error', () => {
      this.#lines.close();
    });
    this.#helper.stdin?.on('error', () => undefined);
    this.#lines = createInterface({
      input: this.#helper.stdout ?? process.stdin,
      crlfDelay: Infinity,
    });
  }

  async ready(): Promise<this> {
    await this.#expect('ready');
    return this;
  }

  async start(program: Program): Promise<ChildProcess> {
    const child = launch(program);
    const answer = this.#expect('ok');
    this.#helper.stdin?.write(`${String(child.pid)}\n`);
    try {
      await answer;
    } catch (error) {
      child.kill();
      throw error;
    }
    return go(child, program);
  }

  end(): Promise<void> {
    this.#ending ??= this.#end();
    return this.#ending;
  }

  async #end(): Promise<void> {
    const helper = this.#helper;
    // Already gone means Windows ended the step's processes in the middle of the work.
    const early = helper.pid === undefined || hasEnded(helper);
    helper.stdin?.end();
    this.#lines.close();
    if (!early) {
      const gone = once(helper, 'exit');
      const stuck = setTimeout(() => helper.kill(), PROGRAMS.helperEndMs);
      await gone;
      clearTimeout(stuck);
    }
    if (early || helper.exitCode !== ENDED_AS_ASKED) {
      throw new RunnerError('the step was stopped from outside; its result does not count');
    }
  }

  async #expect(word: string): Promise<void> {
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(PROGRAMS.helperAnswerMs)]);
    const closed = (): void => {
      stop.abort();
    };
    this.#lines.once('close', closed);
    try {
      const [line] = (await once(this.#lines, 'line', { signal })) as [string];
      if (line === word) return;
    } catch {
      // No answer: refused below.
    } finally {
      this.#lines.off('close', closed);
    }
    await this.end().catch(() => undefined);
    throw new RunnerError('the step was stopped: its processes could not be put in a job');
  }
}

/** A group for the next step. Open it first, so a step never starts without one. */
export async function openProcessGroup(): Promise<ProcessGroup> {
  return process.platform === 'win32' ? new WindowsJob().ready() : new PosixGroup();
}
