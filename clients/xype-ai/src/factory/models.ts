// The model of each step in words a person knows, and the choice of another one.

import {
  modelName,
  printable,
  runCli,
  type ClaudeModel,
  type FactoryWiring,
  type ModelSetting,
  type ModelStep,
} from 'factory-spine';

const STEPS: Readonly<Record<ModelStep, readonly [name: string, about: string]>> = {
  intake: ['Read the issue', 'Decides whether the issue is clear enough to work on'],
  spec: ['Write the spec', 'Says what will be built, for your approval'],
  tests: ['Write the tests', 'Turns the approved spec into tests before the code exists'],
  build: ['Build', 'Writes the code that makes the tests pass'],
  review: ['Review', 'Looks for problems in the change'],
  'review-high-risk': ['Review of high-risk changes', 'The same, when the change is risky'],
  refute: ['Check the findings', 'Drops review findings that do not hold'],
  risk: ['Judge the risk', 'Says how risky the change is'],
  verify: ['Check in the browser', 'Writes the checks of the deployed change'],
  explore: ['Explore the project', 'Looks for problems at the test address'],
  retro: ['Improve the factory', 'Proposes better settings from past jobs'],
  triage: ['Sort reports', 'Says what new reports are, and which are real'],
};

export const stepName = (step: ModelStep): string => STEPS[step][0];
export const stepAbout = (step: ModelStep): string => STEPS[step][1];

/** `claude-opus-5-6` is Opus 5.6; a name of another form stays as it is. */
export function modelLabel(model: string): string {
  const [, family, version, long] =
    /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(\[1m\])?$/.exec(model) ?? [];
  if (family === undefined || version === undefined) return model;
  const name = `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}`;
  return long === undefined ? name : `${name}, long context`;
}

/** The models the steps use, each once, for the closed row. */
export function modelsSummary(settings: readonly ModelSetting[]): string {
  return [...new Set(settings.map(({ model }) => modelLabel(model)))].join(', ');
}

export interface ModelOffer {
  /** Undefined goes back to the project's own model. */
  readonly model: string | undefined;
  readonly label: string;
  readonly note: string;
  /** What Claude Code says about the model. */
  readonly about: string;
}

/**
 * What to choose from: the models Claude Code has for this person's plan. The one in use is
 * first, so Enter alone changes nothing.
 */
export function modelOffers(
  setting: ModelSetting | undefined,
  models: readonly ClaudeModel[],
): readonly ModelOffer[] {
  const own = setting === undefined ? 'each step has its own' : modelLabel(setting.byDefault);
  const project = { model: undefined, label: 'The project’s model', note: own, about: '' };
  const known = models.map(({ name, about }) => offerOf(name, about, name === setting?.model));
  const inUse =
    setting === undefined
      ? []
      : [known.find(({ model }) => model === setting.model) ?? offerOf(setting.model, '', true)];
  const others = known.filter((offer) => !inUse.includes(offer));
  const byName = [...inUse, ...others];
  return setting?.chosen !== true ? [project, ...byName] : [...byName, project];
}

const offerOf = (name: string, about: string, used: boolean): ModelOffer => ({
  model: name,
  label: modelLabel(name),
  note: used ? `${name}, in use` : name,
  about: printable(about),
});

/** Why a typed name cannot be a model; undefined when it can. */
export function modelProblem(text: string): string | undefined {
  try {
    modelName(text.trim(), 'this');
    return undefined;
  } catch {
    return 'Write the model’s name as Claude Code knows it, like claude-opus-5-6';
  }
}

/** Runs the spine's own command, so a job that runs or a doubt after one stops it. */
export async function chooseModel(
  root: string,
  step: ModelStep | 'all',
  model: string | undefined,
  wiring: FactoryWiring,
): Promise<void> {
  const said: string[] = [];
  const say = (line: string): void => void said.push(line);
  const words = ['set-model', `${step}=${model ?? 'default'}`, '--root', root];
  const code = await runCli(words, { out: say, err: say, interactive: true, cwd: root, wiring });
  if (code !== 0) throw new Error(said.join('\n'));
}
