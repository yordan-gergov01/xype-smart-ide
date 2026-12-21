import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import type { Executable } from '#spine/claude-process-runner.ts';
import { IssueSourceError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import type { Env } from '#spine/find-program.ts';
import type { IssueRecord, IssueSource } from '#spine/issues.ts';

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 4 * 1024 * 1024;
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;
const REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
/** Named on every call, so a `gh` signed in only to another host never answers instead. */
const HOST = 'github.com';

export interface GhIssueSourceOptions {
  /** `gh` by absolute path (tests: `node fake-gh.mjs`). */
  readonly executable: Executable;
  /** `owner/name` on github.com, from the project's remote. */
  readonly repo: string;
  readonly env: Env;
}

/** Variables that would point `gh` at another host or repository than the one named. */
const REDIRECTS = new Set(['GH_HOST', 'GH_REPO']);

/**
 * `gh`'s environment: the person's own (its sign-in is `gh`'s business, never read here),
 * without prompts, pagers, colour or update checks.
 */
function ghEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && !REDIRECTS.has(name.toUpperCase())) out[name] = value;
  }
  return {
    ...out,
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    NO_COLOR: '1',
    GH_PAGER: '',
  };
}

function parsed(text: string, what: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new IssueSourceError(`gh ${what} printed something other than JSON`);
  }
}

function record(value: unknown): IssueRecord {
  const bad = (): never => {
    throw new IssueSourceError('gh issue view printed an issue in an unknown shape');
  };
  if (!isRecord(value)) return bad();
  const { number, title, body, url, state, labels, author } = value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number)) return bad();
  if (typeof title !== 'string' || typeof body !== 'string' || typeof url !== 'string') {
    return bad();
  }
  if (!Array.isArray(labels) || !isRecord(author) || typeof author.login !== 'string') {
    return bad();
  }
  const names = labels.map((label: unknown) =>
    isRecord(label) && typeof label.name === 'string' ? label.name : bad(),
  );
  return { number, title, body, url, open: state === 'OPEN', labels: names, author: author.login };
}

/**
 * The GitHub adapter: runs `gh` without a shell, in an empty folder (so it never reads the
 * project's git), always naming the repository.
 */
export class GhIssueSource implements IssueSource {
  readonly #executable: Executable;
  readonly #repo: string;
  readonly #env: Record<string, string>;

  constructor(options: GhIssueSourceOptions) {
    if (!isAbsolute(options.executable.file)) {
      throw new IssueSourceError('gh must be given as an absolute path');
    }
    if (!REPO.test(options.repo)) throw new IssueSourceError('the repository must be owner/name');
    this.#executable = options.executable;
    this.#repo = options.repo;
    this.#env = ghEnv(options.env);
  }

  async labelled(label: string, signal: AbortSignal): Promise<readonly number[]> {
    const args = ['issue', 'list', '--repo', `${HOST}/${this.#repo}`, '--label', label];
    const out = await this.#gh(
      [...args, '--state', 'open', '--limit', '100', '--json', 'number'],
      signal,
    );
    const list = parsed(out, 'issue list');
    if (!Array.isArray(list)) throw new IssueSourceError('gh issue list printed no list');
    return list.map((item: unknown) => {
      const value = isRecord(item) ? item.number : undefined;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
        throw new IssueSourceError('gh issue list printed an unknown issue number');
      }
      return value;
    });
  }

  async get(issue: number, signal: AbortSignal): Promise<IssueRecord> {
    const fields = 'number,title,body,url,state,labels,author';
    const repo = `${HOST}/${this.#repo}`;
    const args = ['issue', 'view', String(issue), '--repo', repo, '--json', fields];
    const found = record(parsed(await this.#gh(args, signal), 'issue view'));
    // Also refuses a pull request, whose link has `/pull/`.
    // GitHub names owners and repositories without regard to case.
    const prefix = `https://${HOST}/${this.#repo}/issues/`.toLowerCase();
    if (!found.url.toLowerCase().startsWith(prefix)) {
      throw new IssueSourceError('gh issue view answered for another repository or a pull request');
    }
    return found;
  }

  async canWrite(login: string, signal: AbortSignal): Promise<boolean> {
    // A bot's login (`app/…`) or anything else unusual is never a writer.
    if (!LOGIN.test(login)) return false;
    const path = `repos/${this.#repo}/collaborators/${login}/permission`;
    const args = ['api', '--hostname', HOST, path];
    const answer = parsed(await this.#gh(args, signal, 'gh api (the permission check)'), 'api');
    const permission = isRecord(answer) ? answer.permission : undefined;
    return permission === 'admin' || permission === 'write';
  }

  async #gh(
    args: readonly string[],
    signal: AbortSignal,
    what = `gh ${args.slice(0, 2).join(' ')}`,
  ): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'xype-gh-'));
    try {
      return await this.#spawn(args, dir, signal, what);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** stdout of a successful `gh`; the error names the command only, never its output. */
  #spawn(args: readonly string[], cwd: string, signal: AbortSignal, what: string): Promise<string> {
    const { file } = this.#executable;
    return new Promise((done, fail) => {
      const child = spawn(file, [...this.#executable.args, ...args], {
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
        fail(new IssueSourceError(`${what} could not run`));
      });
      child.once('close', (code) => {
        if (code !== 0) fail(new IssueSourceError(`${what} failed (is gh signed in?)`));
        else if (size > MAX_OUTPUT) fail(new IssueSourceError(`${what} printed too much`));
        else done(Buffer.concat(chunks).toString('utf8'));
      });
    });
  }
}
