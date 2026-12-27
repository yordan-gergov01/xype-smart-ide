import type { AgentConfigStage } from 'factory-pack';

import { ConfigInvalidError } from '#spine/errors.ts';
import { isRecord, onlyKeys, type Fields } from '#spine/fields.ts';
import { MAX_REVIEW_ROUNDS } from '#spine/job.ts';

/**
 * `.factory/config.json` is a few hundred bytes; larger text is refused. The reader (4.x)
 * checks the file's size before reading it.
 */
export const MAX_CONFIG_BYTES = 64 * 1024;

/** The stages that run an agent, each with its own limits. */
export const AGENT_STAGES = ['intake', 'spec', 'build', 'review', 'refute', 'risk'] as const;
export type AgentStage = (typeof AGENT_STAGES)[number];

export interface StageLimits {
  readonly model: string;
  /** Only the review stage: the model used when the job's risk band is high. */
  readonly modelHighRisk?: string;
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
}

/** Where the verifier checks deployed work, and the limits of its agent. */
export interface VerifyConfig extends StageLimits {
  /** An origin like `https://test.example.com`; nothing else is reachable from the checks. */
  readonly address: string;
}

/** The limits of one night of the explorer, all its rounds together. */
export interface ExploreConfig extends StageLimits {
  readonly maxMinutes: number;
  readonly maxProposals: number;
}

/** The limits of one look back at the factory's own jobs. */
export interface RetroConfig extends StageLimits {
  readonly maxProposals: number;
}

/** A project's `.factory/config.json`, validated. */
export interface FactoryConfig {
  readonly pack: string;
  readonly parallelJobs: number;
  readonly reviewRounds: number;
  readonly stages: Readonly<Record<AgentStage, StageLimits>>;
  /** Undefined when the project names no address: the verify stage is skipped. */
  readonly verify: VerifyConfig | undefined;
  /** Undefined when the project does not want to be explored. */
  readonly explore: ExploreConfig | undefined;
  /** Undefined when the project does not want proposals from its own jobs. */
  readonly retro: RetroConfig | undefined;
}

/** The model and caps an agent runs with. */
export function limitsFor(config: FactoryConfig, stage: AgentConfigStage): StageLimits {
  if (stage !== 'verify' && stage !== 'explore' && stage !== 'retro') return config.stages[stage];
  return config[stage] ?? fail(`it has no block "${stage}"`);
}

const MODEL = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const VERSION = /^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/;

function fail(problem: string): never {
  throw new ConfigInvalidError(problem);
}

function integer(value: unknown, min: number, max: number, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${what} must be a whole number from ${String(min)} to ${String(max)}`);
  }
  return value;
}

function budget(value: unknown, what: string): number {
  const cents = typeof value === 'number' ? value * 100 : NaN;
  if (!(cents >= 1 && cents <= 10_000) || Math.abs(cents - Math.round(cents)) > 1e-9) {
    fail(`${what} must be from 0.01 to 100 with at most two decimals`);
  }
  return value as number;
}

function model(value: unknown, what: string): string {
  if (typeof value !== 'string' || !MODEL.test(value)) fail(`${what} is not a model name`);
  return value;
}

function limitsOf(value: Fields, what: string): StageLimits {
  return {
    model: model(value.model, `${what}.model`),
    maxTurns: integer(value.max_turns, 1, 500, `${what}.max_turns`),
    maxBudgetUsd: budget(value.max_budget_usd, `${what}.max_budget_usd`),
  };
}

const LIMIT_KEYS = ['model', 'max_turns', 'max_budget_usd'];

function stageLimits(stage: AgentStage, value: unknown): StageLimits {
  const keys = stage === 'review' ? [...LIMIT_KEYS, 'model_high_risk'] : LIMIT_KEYS;
  if (!isRecord(value) || !onlyKeys(value, keys)) fail(`stages.${stage} has unknown or no fields`);
  const limits = limitsOf(value, `stages.${stage}`);
  if (value.model_high_risk === undefined) return limits;
  return {
    ...limits,
    modelHighRisk: model(value.model_high_risk, `stages.${stage}.model_high_risk`),
  };
}

function stagesOf(value: unknown): Record<AgentStage, StageLimits> {
  const keys = isRecord(value) ? Object.keys(value) : [];
  if (
    !isRecord(value) ||
    keys.length !== AGENT_STAGES.length ||
    !AGENT_STAGES.every((s) => keys.includes(s))
  ) {
    fail(`stages must list exactly ${AGENT_STAGES.join(', ')}`);
  }
  const stages = value;
  return Object.fromEntries(
    AGENT_STAGES.map((stage) => [stage, stageLimits(stage, stages[stage])]),
  ) as Record<AgentStage, StageLimits>;
}

const LOCAL = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;

/**
 * An address the browser checks may reach: an https origin, or http on this machine. No path,
 * and no sign-in in it, since the file is committed.
 */
export function checkedOrigin(value: unknown): string {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  if (url === null || (value !== url.origin && value !== `${url.origin}/`)) {
    fail('verify.address must be an address like https://test.example.com, without a path');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.test(url.hostname))) {
    fail('verify.address must begin with https:// (http:// only on this machine)');
  }
  return url.origin;
}

function verifyOf(value: unknown): VerifyConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !onlyKeys(value, ['address', ...LIMIT_KEYS])) {
    fail('verify has unknown fields');
  }
  return { address: checkedOrigin(value.address), ...limitsOf(value, 'verify') };
}

function exploreOf(value: unknown, verify: VerifyConfig | undefined): ExploreConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !onlyKeys(value, [...LIMIT_KEYS, 'max_minutes', 'max_proposals'])) {
    fail('explore has unknown fields');
  }
  if (verify === undefined) fail('explore needs the block "verify", which names the address');
  return {
    ...limitsOf(value, 'explore'),
    maxMinutes: integer(value.max_minutes, 5, 240, 'explore.max_minutes'),
    maxProposals: integer(value.max_proposals, 1, 10, 'explore.max_proposals'),
  };
}

function retroOf(value: unknown): RetroConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !onlyKeys(value, [...LIMIT_KEYS, 'max_proposals'])) {
    fail('retro has unknown fields');
  }
  return {
    ...limitsOf(value, 'retro'),
    maxProposals: integer(value.max_proposals, 1, 10, 'retro.max_proposals'),
  };
}

/** Validates `.factory/config.json`; errors name the problem, never the file's content. */
export function parseFactoryConfig(text: string): FactoryConfig {
  if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) fail('the file is too large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail('the file is not JSON');
  }
  const keys = ['pack', 'parallel_jobs', 'review_rounds', 'stages', 'verify', 'explore', 'retro'];
  if (!isRecord(value) || !onlyKeys(value, keys)) fail('unknown or missing top-level fields');
  if (typeof value.pack !== 'string' || !VERSION.test(value.pack)) {
    fail('pack must be a version like 1.2.3');
  }
  const verify = verifyOf(value.verify);
  return {
    pack: value.pack,
    parallelJobs: integer(value.parallel_jobs, 1, 8, 'parallel_jobs'),
    reviewRounds: integer(value.review_rounds, 1, MAX_REVIEW_ROUNDS, 'review_rounds'),
    stages: stagesOf(value.stages),
    verify,
    explore: exploreOf(value.explore, verify),
    retro: retroOf(value.retro),
  };
}
