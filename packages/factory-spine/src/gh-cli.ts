import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import type { Executable } from '#spine/claude-process-runner.ts';
import type { FactoryError } from '#spine/errors.ts';
import type { Env } from '#spine/find-program.ts';

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 4 * 1024 * 1024;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const INPUT = 'input.json';
/** Named on every call, so a `gh` signed in only to another host never answers instead. */
export const GITHUB = 'github.com';

/**
 * Withheld: what would point `gh` at another host or repository than the one named, and the
 * sign-in of `claude`, which `gh` has no use for.
 */
const WITHHELD = /^(?:GH_HOST|GH_REPO|(?:ANTHROPIC|CLAUDE)_.*)$/i;

export interface GhOptions {
  /** `gh` by absolute path (tests: `node fake-gh.mjs`). */
  readonly executable: Executable;
  /** `owner/name` on github.com, from the project's remote. */
  readonly repo: string;
  readonly env: Env;
}

export interface GhCall {
  /** Names the call in an error; default its first two words. */
  readonly what?: string;
  /** Sent as JSON through a file, never on the command line. */
  readonly input?: unknown;
  /** Exit codes that are answers, not failures. */
  readonly okCodes?: readonly number[];
}

/**
 * `gh`'s environment: the person's own (its sign-in is `gh`'s business, never read here),
 * without prompts, pagers, colour or update checks.
 */
function ghEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !WITHHELD.test(name)) out[name] = value;
  }
  return {
    ...out,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
    GH_PAGER: '',
  };
}

/**
 * The user's `gh`, run without a shell in an empty folder (so it never reads the project's
 * git). Errors name the command only, never its output; `fail` makes the caller's own type.
 */
export class GhCli {
  readonly repo: string;
  readonly #executable: Executable;
  readonly #env: Record<string, string>;
  readonly #fail: (message: string) => FactoryError;

  constructor(options: GhOptions, fail: (message: string) => FactoryError) {
    if (!isAbsolute(options.executable.file)) throw fail('gh must be given as an absolute path');
    if (!REPO.test(options.repo)) throw fail('the repository must be owner/name');
    this.repo = options.repo;
    this.#executable = options.executable;
    this.#env = ghEnv(options.env);
    this.#fail = fail;
  }

  /** The parsed JSON of a `gh` call. */
  async json(args: readonly string[], signal: AbortSignal, call: GhCall = {}): Promise<unknown> {
    const what = call.what ?? `gh ${args.slice(0, 2).join(' ')}`;
    const dir = await mkdtemp(join(tmpdir(), 'xype-gh-'));
    let text: string;
    try {
      const input = call.input === undefined ? [] : ['--input', INPUT];
      if (input.length > 0) await writeFile(join(dir, INPUT), JSON.stringify(call.input));
      text = await this.#spawn([...args, ...input], dir, signal, { ...call, what });
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw this.#fail(`${what} printed something other than JSON`);
    }
  }

  #spawn(
    args: readonly string[],
    cwd: string,
    signal: AbortSignal,
    { what, okCodes = [] }: GhCall & { readonly what: string },
  ): Promise<string> {
    return new Promise((done, fail) => {
      const child = spawn(this.#executable.file, [...this.#executable.args, ...args], {
        cwd,
        env: this.#env,
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
        windowsHide: true,
        timeout: TIMEOUT_MS,
        signal,
      });
      const chunks: Buffer[] = [];
      let size = 0;
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_OUTPUT) chunks.push(chunk);
      });
      child.once('error', () => {
        fail(this.#fail(`${what} could not run`));
      });
      child.once('close', (code) => {
        if (code === null || (code !== 0 && !okCodes.includes(code))) {
          fail(this.#fail(`${what} failed (is gh signed in?)`));
        } else if (size > MAX_OUTPUT) fail(this.#fail(`${what} printed too much`));
        else done(Buffer.concat(chunks).toString('utf8'));
      });
    });
  }
}
