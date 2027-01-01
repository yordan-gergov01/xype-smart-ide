import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { DOCUMENTS } from 'xype-config';

import { ConfigInvalidError, ModelChoiceError } from '#spine/errors.ts';
import { AGENT_STAGES, modelName, type FactoryConfig } from '#spine/factory-config.ts';
import { isRecord, onlyKeys } from '#spine/fields.ts';
import { lstatIfAny, renameOver } from '#spine/fs-paths.ts';

/** Everything that has a model of its own, in the order a job meets it. */
export const MODEL_STEPS = [
  'intake',
  'spec',
  'tests',
  'build',
  'review',
  'review-high-risk',
  'refute',
  'risk',
  'verify',
  'explore',
  'retro',
  'triage',
] as const;
export type ModelStep = (typeof MODEL_STEPS)[number];

/** The models a person chose on this machine; a step without one keeps the project's. */
export type ModelChoices = Readonly<Partial<Record<ModelStep, string>>>;

/** One project's choices, outside the repository: they are a person's, not the project's. */
export const modelsFile = (xypeHome: string, project: string): string =>
  join(xypeHome, 'models', `${project}.json`);

const BROKEN =
  "your model choices cannot be read; go back to the project's models for all steps, " +
  'then choose again';

/**
 * The person's choices. A file nobody can read is refused, never ignored: the work would
 * otherwise be done by, and cost as much as, another model without a word.
 */
export async function readChoices(file: string): Promise<ModelChoices> {
  const info = await lstatIfAny(file);
  if (info === undefined) return {};
  // Behind a link the integrity check would not see a change.
  if (!info.isFile() || info.size > DOCUMENTS.maxModelChoices) throw new ModelChoiceError(BROKEN);
  try {
    const value: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!isRecord(value) || !onlyKeys(value, MODEL_STEPS)) throw new ModelChoiceError(BROKEN);
    for (const [step, name] of Object.entries(value)) modelName(name, step);
    return value;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof ConfigInvalidError) {
      throw new ModelChoiceError(BROKEN);
    }
    throw error;
  }
}

export async function writeChoices(file: string, choices: ModelChoices): Promise<void> {
  if (Object.keys(choices).length === 0) {
    await rm(file, { force: true });
    return;
  }
  await mkdir(dirname(file), { recursive: true });
  const fresh = `${file}.${randomUUID()}`;
  await writeFile(fresh, `${JSON.stringify(choices, null, 2)}\n`);
  await renameOver(fresh, file);
}

function using<T extends { readonly model: string }>(limits: T, model: string | undefined): T {
  return model === undefined ? limits : { ...limits, model };
}

/** The config with the person's models in it; turns and budgets stay the project's. */
export function withChoices(config: FactoryConfig, choices: ModelChoices): FactoryConfig {
  const stages = Object.fromEntries(
    AGENT_STAGES.map((stage) => [stage, using(config.stages[stage], choices[stage])]),
  ) as Record<(typeof AGENT_STAGES)[number], FactoryConfig['stages']['review']>;
  const high = choices['review-high-risk'];
  if (high !== undefined) stages.review = { ...stages.review, modelHighRisk: high };
  return {
    ...config,
    stages,
    verify: config.verify && using(config.verify, choices.verify),
    explore: config.explore && using(config.explore, choices.explore),
    retro: config.retro && using(config.retro, choices.retro),
    triage: using(config.triage, choices.triage),
  };
}
