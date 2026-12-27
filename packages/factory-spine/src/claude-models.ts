import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { childEnv, type Executable } from '#spine/claude-process-runner.ts';
import { ClaudeAuthError } from '#spine/errors.ts';
import { modelName } from '#spine/factory-config.ts';
import { isRecord, type Fields } from '#spine/fields.ts';
import { killTree } from '#spine/process-tree.ts';
import { LineSplitter } from '#spine/line-splitter.ts';

/** A model the person's own Claude Code offers for their plan. */
export interface ClaudeModel {
  /** The full name that `claude --model` takes. */
  readonly name: string;
  /** Claude Code's own words about it. */
  readonly about: string;
}

/** Asks the person's `claude` which models it has; starts no work and costs nothing. */
export interface ClaudeModels {
  list(signal: AbortSignal): Promise<readonly ClaudeModel[]>;
}

const TIMEOUT_MS = 30_000;
/** How long output that was written before the end may still come. */
const LAST_WORDS_MS = 500;
const MAX_MODELS = 50;
const MAX_ABOUT = 200;
const REQUEST_ID = 'xype-models';
const REQUEST = {
  type: 'control_request',
  request_id: REQUEST_ID,
  request: { subtype: 'initialize' },
};
/** The person's own settings may narrow the list; no hook, server or project takes part. */
const ARGS = [
  '--output-format',
  'stream-json',
  '--verbose',
  '--input-format',
  'stream-json',
  '--setting-sources',
  'user',
  '--settings',
  JSON.stringify({ disableAllHooks: true }),
  '--strict-mcp-config',
  '--no-session-persistence',
];

const noList = (): ClaudeAuthError => new ClaudeAuthError('claude did not say which models it has');

function modelOf(row: unknown): ClaudeModel | undefined {
  if (!isRecord(row)) return undefined;
  try {
    // An alias such as `opus` moves to a newer model by itself; the full name does not.
    const name = modelName(row.resolvedModel ?? row.value, 'the model');
    const about = typeof row.description === 'string' ? row.description : '';
    return { name, about: about.slice(0, MAX_ABOUT) };
  } catch {
    return undefined;
  }
}

/** The body of the answer to our one request; undefined for any other line. */
function answerIn(line: string): Fields | undefined {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRecord(message) || message.type !== 'control_response') return undefined;
  const { response } = message;
  return isRecord(response) && response.request_id === REQUEST_ID ? response : undefined;
}

/**
 * The models in Claude Code's answer, each once; none when it refused. The answer also names
 * the account: nothing but the models is read from it. Undefined when the line is no answer.
 */
export function modelsIn(line: string): readonly ClaudeModel[] | undefined {
  const answer = answerIn(line);
  if (answer === undefined) return undefined;
  const found: unknown = isRecord(answer.response) ? answer.response.models : undefined;
  const rows: readonly unknown[] = Array.isArray(found) ? found : [];
  // The row `default` repeats another one; that one's own words say more.
  const isDefault = (row: unknown): boolean => isRecord(row) && row.value === 'default';
  const models = new Map<string, ClaudeModel>();
  for (const row of [...rows.filter((one) => !isDefault(one)), ...rows.filter(isDefault)]) {
    const model = modelOf(row);
    if (model !== undefined && !models.has(model.name)) models.set(model.name, model);
  }
  return [...models.values()].slice(0, MAX_MODELS);
}

/** The real adapter: opens a session without a prompt, reads its greeting and ends it. */
export class ClaudeCliModels implements ClaudeModels {
  readonly #executable: Executable;
  readonly #env: Record<string, string>;
  readonly #timeoutMs: number;

  constructor(
    executable: Executable,
    env: Readonly<Record<string, string | undefined>>,
    timeoutMs = TIMEOUT_MS,
  ) {
    if (!isAbsolute(executable.file)) {
      throw new ClaudeAuthError('the claude executable must be given as an absolute path');
    }
    this.#executable = executable;
    this.#env = childEnv(env);
    this.#timeoutMs = timeoutMs;
  }

  /** Runs in an empty folder, so no project's Claude Code settings take part. */
  async list(signal: AbortSignal): Promise<readonly ClaudeModel[]> {
    const dir = await mkdtemp(join(tmpdir(), 'xype-models-'));
    try {
      return await this.#ask(dir, signal);
    } finally {
      // Windows keeps the folder of a program that is just ending; the list is what counts.
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
        () => undefined,
      );
    }
  }

  #ask(cwd: string, signal: AbortSignal): Promise<readonly ClaudeModel[]> {
    const { file, args } = this.#executable;
    return new Promise((done, fail) => {
      const child = spawn(file, [...args, ...ARGS], {
        cwd,
        env: this.#env,
        stdio: ['pipe', 'pipe', 'ignore'],
        shell: false,
        windowsHide: true,
        // A group of its own there, so that `killTree` reaches what it started.
        detached: process.platform !== 'win32',
      });
      const timers: NodeJS.Timeout[] = [];
      /** The first answer, end or stop counts; claude is not needed after any of them. */
      const settle = (models: readonly ClaudeModel[]): void => {
        for (const timer of timers.splice(0)) clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        child.removeAllListeners('exit');
        if (models.length > 0) done(models);
        else fail(noList());
        killTree(child, true);
      };
      const stop = (): void => {
        settle([]);
      };
      const lines = new LineSplitter((line) => {
        const models = modelsIn(line);
        if (models !== undefined) settle(models);
      });
      timers.push(setTimeout(stop, this.#timeoutMs));
      signal.addEventListener('abort', stop, { once: true });
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        lines.push(chunk);
      });
      child.once('error', stop);
      // `close` waits for every program that holds the output; one left behind may never end.
      child.once('close', stop);
      child.once('exit', () => timers.push(setTimeout(stop, LAST_WORDS_MS)));
      // A claude that has already ended cannot be written to; its end says so.
      child.stdin.on('error', () => undefined);
      child.stdin.write(`${JSON.stringify(REQUEST)}\n`);
      if (signal.aborted) stop();
    });
  }
}
