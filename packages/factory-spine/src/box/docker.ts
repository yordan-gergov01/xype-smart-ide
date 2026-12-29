import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import type { BoxEnding } from '#spine/box/box.ts';
import { MAX_BOX_LOG } from '#spine/box/box.ts';
import { BoxError } from '#spine/errors.ts';
import { envValue, findProgram, pathDirs, type Env } from '#spine/find-program.ts';

/** Where the Docker program is, and which engine on this machine it talks to. */
export interface DockerAt {
  /** An absolute path. */
  readonly file: string;
  /** A local pipe or socket; never another machine. */
  readonly engine: string;
  /**
   * A folder without settings. The person's own can name a proxy with a sign-in, which Docker
   * would hand to every container.
   */
  readonly config: string;
}

export interface DockerAnswer {
  readonly code: number;
  readonly stdout: Buffer;
  /** For diagnosis on this machine. */
  readonly stderr: string;
}

const SHORT_MS = 60_000;
const MAX_ANSWER = 64 * 1024 * 1024;
const TAIL = 4096;

/** `docker` on `PATH`, or where Docker Desktop puts it. */
export function findDocker(env: Env, platform: NodeJS.Platform): string | undefined {
  if (platform === 'win32') {
    const programs = envValue(env, 'PROGRAMFILES');
    const desktop =
      programs === undefined ? [] : [join(programs, 'Docker', 'Docker', 'resources', 'bin')];
    return findProgram('docker.exe', [...desktop, ...pathDirs(env)]);
  }
  const usual = ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'];
  return findProgram('docker', [...pathDirs(env), ...usual]);
}

/** The engines this machine may have, the likely one first. */
export function enginesOf(home: string, platform: NodeJS.Platform): readonly string[] {
  if (platform === 'win32') {
    return ['npipe:////./pipe/dockerDesktopLinuxEngine', 'npipe:////./pipe/docker_engine'];
  }
  return [`unix://${home}/.docker/run/docker.sock`, 'unix:///var/run/docker.sock'];
}

/** What the program needs to run; nothing of it reaches a container. */
const KEPT =
  /^(?:PATH|SYSTEMROOT|WINDIR|PROGRAMFILES|PROGRAMDATA|TEMP|TMP|TMPDIR|HOME|USERPROFILE)$/i;

function dockerEnv(config: string): Record<string, string> {
  const out: Record<string, string> = { DOCKER_CONFIG: config, DOCKER_BUILDKIT: '1' };
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && KEPT.test(name)) out[name] = value;
  }
  return out;
}

export interface AskOptions {
  readonly input?: string | Buffer | Readable;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** More output than this fails the call. */
  readonly maxBytes?: number;
}

export interface FollowOptions {
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
  /** Ends what runs in the container; ending `docker` alone would leave it running. */
  readonly stop: () => Promise<void>;
}

/** How long a stopped command may take to end before `docker` itself is ended. */
const STOP_MS = 15_000;

/** Runs the `docker` program. Errors name the step only, never output or paths. */
export class Docker {
  readonly #at: DockerAt;

  constructor(at: DockerAt) {
    this.#at = at;
  }

  #start(args: readonly string[], input: 'pipe' | 'ignore'): ChildProcess {
    const { file, engine, config } = this.#at;
    return spawn(file, ['-H', engine, ...args], {
      stdio: [input, 'pipe', 'pipe'],
      env: dockerEnv(config),
      shell: false,
      windowsHide: true,
    });
  }

  /** Runs one short command to its end and returns what it said. */
  async ask(args: readonly string[], options: AskOptions = {}): Promise<DockerAnswer> {
    const { input, timeoutMs = SHORT_MS, signal, maxBytes = MAX_ANSWER } = options;
    const child = this.#start(args, input === undefined ? 'ignore' : 'pipe');
    const limits = [AbortSignal.timeout(timeoutMs), ...(signal === undefined ? [] : [signal])];
    const limit = AbortSignal.any(limits);
    const end = (): void => {
      child.kill('SIGKILL');
    };
    limit.addEventListener('abort', end, { once: true });
    if (limit.aborted) end();
    try {
      give(child, input);
      return await answerOf(child, maxBytes);
    } finally {
      limit.removeEventListener('abort', end);
    }
  }

  /** The same, for a command that has to succeed. */
  async do(what: string, args: readonly string[], options: AskOptions = {}): Promise<Buffer> {
    const answer = await this.ask(args, options);
    if (answer.code !== 0) throw new BoxError(`the box failed: ${what}`);
    return answer.stdout;
  }

  /** Runs a command that may take long and print much; keeps the end of its output. */
  async follow(args: readonly string[], options: FollowOptions): Promise<BoxEnding> {
    const { timeoutMs, signal, stop } = options;
    const started = Date.now();
    const child = this.#start(args, 'ignore');
    let log = '';
    let [timedOut, aborted, stopping] = [false, false, false];
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding('utf8').on('data', (chunk: string) => {
        log = (log + chunk).slice(-MAX_BOX_LOG);
      });
    }
    const timers: NodeJS.Timeout[] = [];
    const halt = (): void => {
      if (stopping) return;
      stopping = true;
      timers.push(setTimeout(() => child.kill('SIGKILL'), STOP_MS).unref());
      stop().catch(() => child.kill('SIGKILL'));
    };
    const onAbort = (): void => {
      aborted = true;
      halt();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    timers.push(
      setTimeout(() => {
        timedOut = true;
        halt();
      }, timeoutMs).unref(),
    );
    if (signal.aborted) onAbort();
    try {
      const code = await ended(child);
      const exitCode = timedOut || aborted ? null : code;
      return { exitCode, timedOut, aborted, log, durationMs: Date.now() - started };
    } finally {
      signal.removeEventListener('abort', onAbort);
      timers.forEach(clearTimeout);
    }
  }
}

function give(child: ChildProcess, input: AskOptions['input']): void {
  // A command that ended without reading it is judged by its exit code.
  child.stdin?.on('error', () => undefined);
  if (input === undefined || child.stdin === null) return;
  if (typeof input === 'string' || Buffer.isBuffer(input)) child.stdin.end(input);
  else {
    // Cut off, so what reads it sees that it is not whole.
    input.once('error', () => child.kill('SIGKILL'));
    input.pipe(child.stdin);
    // Else the program that writes it would wait forever for somebody to read.
    child.once('close', () => input.destroy());
  }
}

/** The exit code; -1 when the program could not start or was ended. */
function ended(child: ChildProcess): Promise<number> {
  return new Promise((done) => {
    child.once('error', () => {
      done(-1);
    });
    child.once('close', (code) => {
      done(code ?? -1);
    });
  });
}

async function answerOf(child: ChildProcess, maxBytes: number): Promise<DockerAnswer> {
  const chunks: Buffer[] = [];
  let size = 0;
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > maxBytes) child.kill('SIGKILL');
    else chunks.push(chunk);
  });
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-TAIL);
  });
  const code = await ended(child);
  return { code: size > maxBytes ? -1 : code, stdout: Buffer.concat(chunks), stderr };
}
