import { RunnerError, RunnerRefusedError } from '#spine/errors.ts';
import { isRecord, type Fields } from '#spine/fields.ts';
import type { StageResult } from '#spine/runner.ts';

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
  return {
    sessionId: session_id,
    claudeCodeVersion: version,
    subtype,
    isError: is_error,
    numTurns: num_turns as number,
    durationMs: duration_ms,
    estimatedCostUsd: total_cost_usd,
  };
}

/** Only these lines are parsed; every other message is counted, never held. */
function mayMatter(line: string): boolean {
  return line.includes('"init"') || line.includes('"result"');
}

/**
 * Reads one `claude -p --output-format stream-json` session line by line. It keeps the
 * Claude Code version and the result; every other message is only counted, so no agent
 * text is held. The `system`/`init` line must come first and report the user's own
 * sign-in.
 */
export class SessionReader {
  #initialised = false;
  #version: string | null = null;
  #result: StageResult | undefined;
  #lines = 0;

  /** Throws `RunnerRefusedError` when the session is not on the user's own sign-in. */
  accept(line: string): void {
    if (line.trim() === '') return;
    this.#lines += 1;
    if (!this.#initialised) {
      this.#beforeInit(line);
      return;
    }
    if (!mayMatter(line)) return;
    const message = parseLine(line);
    if (message?.type === 'result') {
      if (this.#result !== undefined) throw new RunnerError('claude sent a second result');
      this.#result = resultOf(message, this.#version);
    }
  }

  get result(): StageResult | undefined {
    return this.#result;
  }

  get lines(): number {
    return this.#lines;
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

  #init(message: Fields): void {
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
