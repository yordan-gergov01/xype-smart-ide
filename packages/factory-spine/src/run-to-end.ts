import type { ChildProcess } from 'node:child_process';

import { openProcessGroup, type Program } from '#spine/process-group.ts';
import { killTree } from '#spine/process-tree.ts';

/** What is kept of a program's output. */
const MAX_LOG_CHARS = 64 * 1024;

/**
 * The only variables a program the spine starts for its checks gets: no sign-in, no token, and
 * no proxy, which may carry a password.
 */
const PLAIN_VARIABLES: readonly string[] = [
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

/** The allowed variables of `env`; everything else stays behind. */
export function allowedEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && PLAIN_VARIABLES.includes(name.toUpperCase())) out[name] = value;
  }
  return out;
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
    const ending = await new ProgramWatch(child, graceMs).until(timeoutMs, signal);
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
class ProgramWatch {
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
        this.#log = (this.#log + chunk).slice(-MAX_LOG_CHARS);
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
          -MAX_LOG_CHARS,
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
