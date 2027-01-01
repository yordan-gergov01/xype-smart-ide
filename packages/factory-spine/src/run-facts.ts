import { createHash } from 'node:crypto';

import { BOX_TOOL, FILE_TOOLS } from 'factory-pack';

import type { Box } from '#spine/box/box.ts';
import {
  BoxError,
  BrowserCheckError,
  CodeHostError,
  GitError,
  NotDeployedError,
  RunnerError,
  RunnerRefusedError,
} from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';

// What the evaluation of the factory is counted from, next to turns, time and cost. Numbers
// and the fixed words of this file only: nothing an agent, a project or a program wrote.

/** The tools an agent can have; `command` is the box's. */
export const TOOL_WORDS = ['read', 'grep', 'glob', 'edit', 'write', 'command'] as const;
export type ToolWord = (typeof TOOL_WORDS)[number];
export type ToolCounts = Readonly<Partial<Record<ToolWord, number>>>;

const WORDS: ReadonlyMap<string, ToolWord> = new Map<string, ToolWord>([
  ...FILE_TOOLS.map((tool) => [tool, tool.toLowerCase() as Lowercase<typeof tool>] as const),
  [BOX_TOOL, 'command'],
]);
export const toolWord = (tool: string): ToolWord | undefined => WORDS.get(tool);

const sum = (values: readonly number[]): number => values.reduce((all, one) => all + one, 0);

/** What the models read and wrote in one run, all of them together. */
export interface Tokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * Adds up a result's `modelUsage`, which has every model call of the run; its `usage` has only
 * the main loop's. Undefined when the run did not say all of it: a part would look like the whole.
 */
export function tokensOf(modelUsage: unknown): Tokens | undefined {
  if (!isRecord(modelUsage)) return undefined;
  const models = Object.values(modelUsage);
  const all = (name: string): number | undefined => {
    const values = models.map((model) => (isRecord(model) ? model[name] : undefined));
    return values.length > 0 && values.every(isCount) ? Math.round(sum(values)) : undefined;
  };
  const input = all('inputTokens');
  const output = all('outputTokens');
  const cacheRead = all('cacheReadInputTokens');
  const cacheWrite = all('cacheCreationInputTokens');
  if (input === undefined || output === undefined) return undefined;
  if (cacheRead === undefined || cacheWrite === undefined) return undefined;
  return { input, output, cacheRead, cacheWrite };
}

/** Which instructions an agent had: the same digest for the same text, and no text. */
export const instructionsDigest = (prompt: string): string =>
  createHash('sha256').update(prompt).digest('hex').slice(0, 12);

/** The form of a version; anything else is not kept. */
const VERSION = /^\d{1,5}(?:\.\d{1,5}){1,3}(?:-[a-z0-9.]{1,20})?$/;
export const versionOf = (text: string | null): string | undefined =>
  text !== null && VERSION.test(text) ? text : undefined;

/** What a box used; the kernel does not tell it on every machine. */
export interface BoxUse {
  readonly peakMb: number;
  readonly cpuMs: number;
  /** Something in it was ended because the box had no memory left. */
  readonly outOfMemory: boolean;
}

export interface BoxFacts extends Partial<BoxUse> {
  readonly installMs: number;
  /** False when the project's `install.sh` failed. */
  readonly installed: boolean;
}

/** Told about each box before it is removed. It must not throw. */
export type OnBox = (facts: BoxFacts) => void;

export async function factsOf(box: Box): Promise<BoxFacts> {
  const { durationMs, exitCode } = box.installed;
  // The numbers are never worth a run, nor a box that is left behind.
  const use = await box.use().catch(() => undefined);
  return { installMs: durationMs, installed: exitCode === 0, ...use };
}

type Used = BoxFacts & BoxUse;
const tells = (box: BoxFacts): box is Used =>
  box.peakMb !== undefined && box.cpuMs !== undefined && box.outOfMemory !== undefined;

/**
 * Boxes used one after the other as one: their time added up, the most memory of any. What
 * they used is told only when every one of them told it.
 */
export function allBoxes(boxes: readonly BoxFacts[]): BoxFacts | undefined {
  if (boxes.length === 0) return undefined;
  const used = boxes.filter(tells);
  return {
    installMs: sum(boxes.map((box) => box.installMs)),
    installed: boxes.every((box) => box.installed),
    ...(used.length === boxes.length && {
      peakMb: Math.max(...used.map((box) => box.peakMb)),
      cpuMs: sum(used.map((box) => box.cpuMs)),
      outOfMemory: used.some((box) => box.outOfMemory),
    }),
  };
}

/** What outside the agents' work failed, or had to be mended. */
export const TROUBLES = [
  'docker',
  'git',
  'code-host',
  'browser',
  'claude',
  'lock',
  'tracker',
] as const;
export type Trouble = (typeof TROUBLES)[number];

const KINDS: readonly (readonly [new (...args: never[]) => Error, Trouble])[] = [
  [BoxError, 'docker'],
  [GitError, 'git'],
  [CodeHostError, 'code-host'],
  [BrowserCheckError, 'browser'],
  [RunnerError, 'claude'],
  [RunnerRefusedError, 'claude'],
];

/**
 * Undefined for an error of an agent or of the factory itself. `docker` is also a box that could
 * not be made from the project's own Dockerfile: from outside the two look the same.
 */
export const troubleOf = (error: unknown): Trouble | undefined =>
  error instanceof NotDeployedError
    ? undefined
    : KINDS.find(([kind]) => error instanceof kind)?.[1];
