import { ConfigInvalidError } from '#spine/errors.ts';
import { isRecord, onlyKeys } from '#spine/fields.ts';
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

/** A project's `.factory/config.json`, validated. */
export interface FactoryConfig {
  readonly pack: string;
  readonly parallelJobs: number;
  readonly reviewRounds: number;
  readonly stages: Readonly<Record<AgentStage, StageLimits>>;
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

function stageLimits(stage: AgentStage, value: unknown): StageLimits {
  const keys = ['model', 'max_turns', 'max_budget_usd'];
  if (stage === 'review') keys.push('model_high_risk');
  if (!isRecord(value) || !onlyKeys(value, keys)) fail(`stages.${stage} has unknown or no fields`);
  const limits = {
    model: model(value.model, `stages.${stage}.model`),
    maxTurns: integer(value.max_turns, 1, 500, `stages.${stage}.max_turns`),
    maxBudgetUsd: budget(value.max_budget_usd, `stages.${stage}.max_budget_usd`),
  };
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

/** Validates `.factory/config.json`; errors name the problem, never the file's content. */
export function parseFactoryConfig(text: string): FactoryConfig {
  if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BYTES) fail('the file is too large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail('the file is not JSON');
  }
  const keys = ['pack', 'parallel_jobs', 'review_rounds', 'stages'];
  if (!isRecord(value) || !onlyKeys(value, keys)) fail('unknown or missing top-level fields');
  if (typeof value.pack !== 'string' || !VERSION.test(value.pack)) {
    fail('pack must be a version like 1.2.3');
  }
  return {
    pack: value.pack,
    parallelJobs: integer(value.parallel_jobs, 1, 8, 'parallel_jobs'),
    reviewRounds: integer(value.review_rounds, 1, MAX_REVIEW_ROUNDS, 'review_rounds'),
    stages: stagesOf(value.stages),
  };
}
