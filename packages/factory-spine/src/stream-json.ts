import { BOX_TOOL, FILE_TOOLS } from 'factory-pack';

import { RunnerError, RunnerRefusedError } from '#spine/errors.ts';
import { isRecord, type Fields } from '#spine/fields.ts';
import { tokensOf } from '#spine/run-facts.ts';
import { BUSY, type OnBusy, type OnTool, type StageResult } from '#spine/runner.ts';
import { toolUses } from '#spine/tool-use.ts';

/**
 * The only `apiKeySource` a run may report: no API key, so it uses the user's own
 * sign-in (cloud-provider switches are removed from the environment). Anything else,
 * including a missing or future value, stops the run (ADR-0041).
 */
const SIGN_IN_SOURCE = 'none';
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_VERSION_CHARS = 64;

function parseLine(line: string): Fields | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function resultOf(message: Fields, version: string | null): StageResult {
  const { session_id, subtype, is_error, num_turns, duration_ms, total_cost_usd } = message;
  if (
    typeof session_id !== 'string' ||
    !SESSION_ID.test(session_id) ||
    typeof subtype !== 'string' ||
    !/^[a-z_]{1,64}$/.test(subtype) ||
    typeof is_error !== 'boolean' ||
    !Number.isInteger(num_turns) ||
    typeof duration_ms !== 'number' ||
    typeof total_cost_usd !== 'number'
  ) {
    throw new RunnerError('claude sent a result in an unknown shape');
  }
  const tokens = tokensOf(message.modelUsage);
  return {
    sessionId: session_id,
    claudeCodeVersion: version,
    subtype,
    isError: is_error,
    numTurns: num_turns as number,
    durationMs: duration_ms,
    estimatedCostUsd: total_cost_usd,
    ...(tokens !== undefined && { tokens }),
  };
}

/** Only these lines are parsed; every other message is counted, never held. */
function mayMatter(line: string): boolean {
  return ['"init"', '"result"', '"tool_use"', '"api_retry"'].some((word) => line.includes(word));
}

export interface SessionOptions {
  /** The session must have the box's tool. */
  readonly boxed: boolean;
  readonly onTool?: OnTool | undefined;
  readonly onBusy?: OnBusy | undefined;
}

/**
 * Reads one `claude -p --output-format stream-json` session line by line. It keeps the
 * Claude Code version and the result, and passes on which tools are used on what; every
 * other message is only counted, so no agent text is held. The `system`/`init` line must come first and report the user's own
 * sign-in and no shell.
 */
export class SessionReader {
  readonly #boxed: boolean;
  readonly #onTool: OnTool | undefined;
  readonly #onBusy: OnBusy | undefined;
  #initialised = false;
  #version: string | null = null;
  #result: StageResult | undefined;
  #lines = 0;

  constructor({ boxed, onTool, onBusy }: SessionOptions) {
    this.#boxed = boxed;
    this.#onTool = onTool;
    this.#onBusy = onBusy;
  }

  /**
   * Throws `RunnerRefusedError` when the session is not on the user's own sign-in, or has other
   * ways to run commands than it may.
   */
  accept(line: string): void {
    if (line.trim() === '') return;
    this.#lines += 1;
    if (!this.#initialised) {
      this.#beforeInit(line);
      return;
    }
    if (!mayMatter(line)) return;
    const message = parseLine(line);
    if (message === undefined) return;
    for (const use of toolUses(message)) this.#onTool?.(use);
    if (message.type === 'system') this.#system(message);
    if (message.type === 'result') this.#end(message);
  }

  get result(): StageResult | undefined {
    return this.#result;
  }

  get lines(): number {
    return this.#lines;
  }

  /** After init, only a wait for a busy service is of interest. */
  #system(message: Fields): void {
    if (message.subtype !== 'api_retry') return;
    this.#onBusy?.(BUSY.find((why) => why === message.error) ?? 'other');
  }

  #end(message: Fields): void {
    if (this.#result !== undefined) throw new RunnerError('claude sent a second result');
    this.#result = resultOf(message, this.#version);
  }

  /** Until init, every line is read: only `system` messages may come before it. */
  #beforeInit(line: string): void {
    const message = parseLine(line);
    if (message?.type === 'system' && message.subtype === 'init') {
      this.#init(message);
    } else if (message?.type !== 'system') {
      throw new RunnerRefusedError('claude sent work before its init message');
    }
  }

  /** What Claude Code really gave the agent, whatever the arguments asked for (ADR-0058). */
  #checkTools(tools: unknown): void {
    if (!Array.isArray(tools))
      throw new RunnerRefusedError('claude did not say which tools it has');
    const known: readonly unknown[] = [...FILE_TOOLS, BOX_TOOL];
    if (!tools.every((tool) => known.includes(tool))) {
      throw new RunnerRefusedError(
        'claude gave the agent more tools than it may have; it was stopped',
      );
    }
    if (this.#boxed && !tools.includes(BOX_TOOL)) {
      throw new RunnerRefusedError('claude did not start the box server; the agent was stopped');
    }
  }

  #init(message: Fields): void {
    this.#checkTools(message.tools);
    if (message.apiKeySource !== SIGN_IN_SOURCE) {
      throw new RunnerRefusedError(
        'claude did not report your own sign-in (apiKeySource is not "none"); XYPE does not run on API keys until API-key mode is approved',
      );
    }
    const version = message.claude_code_version;
    if (typeof version === 'string' && version.length <= MAX_VERSION_CHARS) {
      this.#version = version;
    }
    this.#initialised = true;
  }
}
