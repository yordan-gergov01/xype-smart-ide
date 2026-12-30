import { isRecord } from '#spine/fields.ts';

/** Metadata lines: when an agent began, what it used, and how long the checks took. */
export const RUNS_FILE = 'runs.jsonl';

/** One agent run as `runs.jsonl` keeps it: ids, counts and cost, never text. */
export interface RunLine {
  readonly agent: string;
  /** How Claude Code says the run ended (`success`, `error_max_turns`, ...). */
  readonly subtype: string;
  readonly isError: boolean;
  readonly turns: number;
  /** Claude Code's own estimate, not a bill. */
  readonly costUsd: number;
}

const WORD = /^[a-z][a-z0-9_-]{0,63}$/;

const isWord = (value: unknown): value is string => typeof value === 'string' && WORD.test(value);
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A line that cannot be read costs a reader one number, not the whole answer. */
function parsed(line: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

/** The objects of a JSON-lines text; a line without its end is still being written. */
export function jsonLines(text: string): readonly Readonly<Record<string, unknown>>[] {
  return text.split('\n').slice(0, -1).map(parsed).filter(isRecord);
}

/** The agent runs of a job; a line of another shape is left out. */
export function runLines(text: string): readonly RunLine[] {
  return jsonLines(text).flatMap(({ agent, subtype, isError, turns, costUsd }) =>
    isWord(agent) && isWord(subtype) && isAmount(turns) && isAmount(costUsd)
      ? [{ agent, subtype, isError: isError === true, turns, costUsd }]
      : [],
  );
}
