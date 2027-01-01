// What a report is asked for, as flat words: the same in the page's address, in the IDE's
// channel and in the question to the hub. Every value is checked wherever it comes in.

import { STAGES } from './hub.ts';
import { AGENTS, MEASURES, SIGNS } from './reports.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// As the hub checks them (`REPOSITORY_PATTERN`, `MODEL_PATTERN`, `JIRA_KEY_PATTERN`).
export const REPOSITORY = /^[a-z0-9_-]{1,39}\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/;
export const JIRA_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,9}$/;
export const MODEL = /^(claude-[a-z0-9.-]{1,56}|fable|opus|sonnet|haiku|other)$/;

const like =
  (pattern: RegExp) =>
  (value: string): boolean =>
    pattern.test(value);
const among =
  (words: readonly string[]) =>
  (value: string): boolean =>
    words.includes(value);

const PARTS = {
  from: like(DAY),
  to: like(DAY),
  repository: like(REPOSITORY),
  ending: among(['merged', 'rejected']),
  agent: among(AGENTS),
  model: like(MODEL),
  stage: among(STAGES),
  measure: among(MEASURES),
  hit: among(['true', 'false']),
  sign: among(SIGNS),
  after: like(ID),
} as const;

export type Part = keyof typeof PARTS;
export type Params = Readonly<Partial<Record<Part, string>>>;

/** The filters of the evaluation, in the order the page shows them. */
export const FILTERS = ['repository', 'ending', 'agent', 'model', 'stage'] as const;
export type Filter = (typeof FILTERS)[number];

export function isPart(name: string, value: unknown): name is Part {
  return Object.hasOwn(PARTS, name) && typeof value === 'string' && PARTS[name as Part](value);
}

/** These parts of it, where they are there. */
export function only(asked: Params, parts: readonly Part[]): Params {
  return Object.fromEntries(parts.flatMap((part) => (part in asked ? [[part, asked[part]]] : [])));
}

export function without(asked: Params, left: Part): Params {
  return Object.fromEntries(Object.entries(asked).filter(([part]) => part !== left));
}

/** Undefined when anything in it is unknown or has another form. */
export function readParams(value: unknown): Params | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const parts = Object.entries(value);
  return parts.every(([name, part]) => isPart(name, part)) ? Object.fromEntries(parts) : undefined;
}
