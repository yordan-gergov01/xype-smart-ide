import { claudeOf, type FactoryCommand } from '#spine/cli-run.ts';
import {
  ClaudeAuthError,
  ConfigInvalidError,
  FactoryError,
  ModelChoiceError,
} from '#spine/errors.ts';
import {
  modelName,
  parseFactoryConfig,
  type AgentStage,
  type FactoryConfig,
} from '#spine/factory-config.ts';
import {
  MODEL_STEPS,
  modelsFile,
  readChoices,
  withChoices,
  writeChoices,
  type ModelChoices,
  type ModelStep,
} from '#spine/model-choice.ts';
import { printable } from '#spine/printable.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** One step and the model its next run uses. */
export interface ModelSetting {
  readonly step: ModelStep;
  readonly model: string;
  /** The project's own model for it. */
  readonly byDefault: string;
  readonly chosen: boolean;
  readonly maxBudgetUsd: number;
}

const fileFor = (trees: Worktrees, xypeHome: string): string => modelsFile(xypeHome, trees.key);

/** The person's choices for a project. */
export function choicesFor(trees: Worktrees, xypeHome: string): Promise<ModelChoices> {
  return readChoices(fileFor(trees, xypeHome));
}

/** The step's model and cap; undefined when the project does not have the step. */
function modelOf(
  config: FactoryConfig,
  step: ModelStep,
): { readonly model: string; readonly maxBudgetUsd: number } | undefined {
  if (step !== 'review-high-risk') {
    return step in config.stages
      ? config.stages[step as AgentStage]
      : config[step as Exclude<ModelStep, AgentStage | 'review-high-risk'>];
  }
  const { model, modelHighRisk, maxBudgetUsd } = config.stages.review;
  return { model: modelHighRisk ?? model, maxBudgetUsd };
}

/** Every step the project has, with what its next run uses. Nothing is started or changed. */
export async function modelSettings(
  root: string,
  xypeHome: string,
): Promise<readonly ModelSetting[]> {
  const trees = await Worktrees.open(root, xypeHome);
  const text = await trees.readAtBase(await trees.projectHead(), '.factory/config.json');
  if (text === undefined) throw new ConfigInvalidError('the project has none committed');
  const config = parseFactoryConfig(text);
  const choices = await choicesFor(trees, xypeHome);
  const effective = withChoices(config, choices);
  return MODEL_STEPS.flatMap((step) => {
    const now = modelOf(effective, step);
    const own = modelOf(config, step);
    if (now === undefined || own === undefined) return [];
    const { model, maxBudgetUsd } = now;
    const chosen = choices[step] !== undefined;
    return [{ step, model, byDefault: own.model, chosen, maxBudgetUsd }];
  });
}

/** `models`: what each step's next run uses, and what Claude Code has to choose from. */
export async function showModels({ root, wiring, out }: FactoryCommand): Promise<number> {
  for (const { step, model, byDefault, chosen } of await modelSettings(root, wiring.xypeHome)) {
    const own = chosen ? ` (your choice; the project's is ${byDefault})` : '';
    out(`  ${step.padEnd(16)} ${model}${own}`);
  }
  try {
    const models = await claudeOf(wiring).models.list(wiring.signal);
    out('Your Claude Code has:');
    for (const { name, about } of models) out(printable(`  ${name.padEnd(28)} ${about}`));
  } catch (error) {
    if (!(error instanceof ClaudeAuthError)) throw error;
    out(error.message);
  }
  return 0;
}

const FORM = 'write <step>=<model>, <step>=default or all=<model>; `models` lists the steps';

function parseChoice(text: string): readonly [steps: readonly ModelStep[], model?: string] {
  const [name = '', model = '', ...rest] = text.split('=');
  const steps = name === 'all' ? MODEL_STEPS : MODEL_STEPS.filter((step) => step === name);
  if (steps.length === 0 || rest.length > 0) throw new FactoryError(FORM);
  if (model === 'default') return [steps];
  try {
    return [steps, modelName(model, name)];
  } catch {
    throw new ModelChoiceError(
      `${JSON.stringify(model)} is not a model name; write it as Claude Code does, like claude-opus-5-6`,
    );
  }
}

/**
 * `set-model`: the person's model for one step or all of them, from the next run on, also of
 * a job that has begun. `all=...` also replaces choices that cannot be read.
 */
export async function setModel(text: string, command: FactoryCommand): Promise<number> {
  const { root, wiring, out, interactive } = command;
  if (!interactive) throw new FactoryError('set-model needs a person at an interactive terminal');
  const [steps, model] = parseChoice(text);
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const all = steps.length === MODEL_STEPS.length;
  const before = all ? {} : await choicesFor(trees, wiring.xypeHome);
  const others = Object.entries(before).filter(([step]) => !steps.some((name) => name === step));
  const chosen = model === undefined ? [] : steps.map((step) => [step, model] as const);
  await writeChoices(fileFor(trees, wiring.xypeHome), Object.fromEntries([...others, ...chosen]));
  out(
    `${all ? 'all steps' : (steps[0] ?? '')}: ${model ?? "the project's model"} from the next run`,
  );
  return 0;
}
