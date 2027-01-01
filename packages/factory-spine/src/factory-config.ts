import type { AgentConfigStage } from 'factory-pack';
import { DOCUMENTS, EXPLORER, JOBS, PROJECT_DEFAULTS, RETRO, TRIAGE } from 'xype-config';

import { ConfigInvalidError } from '#spine/errors.ts';
import { isRecord, onlyKeys, type Fields } from '#spine/fields.ts';

/** The stages that run an agent, each with its own limits. */
export const AGENT_STAGES = [
  'intake',
  'spec',
  'tests',
  'build',
  'review',
  'refute',
  'risk',
] as const;
export type AgentStage = (typeof AGENT_STAGES)[number];

export interface StageLimits {
  readonly model: string;
  /** Only the review stage: the model used when the job's risk band is high. */
  readonly modelHighRisk?: string;
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
}

/** Where a pull request is deployed before its merge. */
export interface PreviewConfig {
  /** An origin; `{number}` in its host stands for the pull request's number. */
  readonly address: string;
  /** The path of a page that shows the full id of the deployed commit and nothing else. */
  readonly version: string;
}

/** How the test account signs in: the page, and what a person reads there. */
export interface SignInConfig {
  readonly path: string;
  /** The labels of the two fields and the name of the button. */
  readonly user: string;
  readonly password: string;
  readonly button: string;
  /** A text that stands on the page only after the sign-in. */
  readonly done: string;
}

/** Where the verifier checks deployed work, and the limits of its agent. */
export interface VerifyConfig extends StageLimits {
  /** An origin like `https://test.example.com`: where merged work is deployed. */
  readonly address: string;
  readonly preview?: PreviewConfig;
  readonly signIn?: SignInConfig;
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

/** The limits of one look at the new reports. */
export interface TriageConfig extends StageLimits {
  readonly maxReports: number;
}

/** What all runs of a job may use together, whatever is tried again. */
export interface JobLimits {
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
  readonly maxMinutes: number;
  /** Builds after failed checks before a person is asked. */
  readonly maxCorrections: number;
}

/** The ids of the statuses a ticket gets at three moments of its job; none: it is not moved. */
export interface JiraStates {
  readonly started?: string;
  /** The pull request waits for a person. */
  readonly review?: string;
  readonly finished?: string;
}

/** The Jira project this project works for. Whose sign-in is used is not in the file. */
export interface JiraPlace {
  /** An address like `https://acme.atlassian.net`. */
  readonly site: string;
  /** The `ABC` of `ABC-12`. */
  readonly project: string;
  readonly states?: JiraStates;
}

/** A project's `.factory/config.json`, validated. */
export interface FactoryConfig {
  readonly pack: string;
  readonly parallelJobs: number;
  readonly reviewRounds: number;
  readonly job: JobLimits;
  readonly stages: Readonly<Record<AgentStage, StageLimits>>;
  /** Undefined when the project names no address: the verify stage is skipped. */
  readonly verify: VerifyConfig | undefined;
  /** Undefined when the project does not want to be explored. */
  readonly explore: ExploreConfig | undefined;
  /** Undefined when the project does not want proposals from its own jobs. */
  readonly retro: RetroConfig | undefined;
  readonly triage: TriageConfig;
  /** Undefined when the project's work comes from GitHub alone. */
  readonly jira: JiraPlace | undefined;
}

/** The model and caps an agent runs with. */
export function limitsFor(config: FactoryConfig, stage: AgentConfigStage): StageLimits {
  const own = stage === 'verify' || stage === 'explore' || stage === 'retro' || stage === 'triage';
  if (!own) return config.stages[stage];
  return config[stage] ?? fail(`it has no block "${stage}"`);
}

/** Claude Code writes `[1m]` after a model used with its long context. */
const MODEL = /^[a-z0-9][a-z0-9.-]{0,63}(\[1m\])?$/;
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

function budget(value: unknown, what: string, max: number = JOBS.maxBudgetUsd): number {
  const cents = typeof value === 'number' ? value * 100 : NaN;
  if (!(cents >= 1 && cents <= max * 100) || Math.abs(cents - Math.round(cents)) > 1e-9) {
    fail(`${what} must be from 0.01 to ${String(max)} with at most two decimals`);
  }
  return value as number;
}

/** A name `claude --model` may be given: never an option, a path or a second word. */
export function modelName(value: unknown, what: string): string {
  if (typeof value !== 'string' || !MODEL.test(value)) fail(`${what} is not a model name`);
  return value;
}

function limitsOf(value: Fields, what: string): StageLimits {
  return {
    model: modelName(value.model, `${what}.model`),
    maxTurns: integer(value.max_turns, 1, JOBS.maxTurns, `${what}.max_turns`),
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
    modelHighRisk: modelName(value.model_high_risk, `stages.${stage}.model_high_risk`),
  };
}

function stagesOf(value: unknown): Record<AgentStage, StageLimits> {
  // A config from before the test writer has no row for it: it then works as the builder does.
  const stages = isRecord(value) ? { tests: value.build, ...value } : ({} as Fields);
  const keys = Object.keys(stages);
  if (keys.length !== AGENT_STAGES.length || !AGENT_STAGES.every((s) => keys.includes(s))) {
    fail(`stages must list exactly ${AGENT_STAGES.join(', ')}`);
  }
  return Object.fromEntries(
    AGENT_STAGES.map((stage) => [stage, stageLimits(stage, stages[stage])]),
  ) as Record<AgentStage, StageLimits>;
}

const LOCAL = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/;

/**
 * An address the browser checks may reach: an https origin, or http on this machine. No path,
 * and no sign-in in it, since the file is committed.
 */
export function checkedOrigin(value: unknown, what = 'verify.address'): string {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  if (url === null || (value !== url.origin && value !== `${url.origin}/`)) {
    fail(`${what} must be an address like https://test.example.com, without a path`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.test(url.hostname))) {
    fail(`${what} must begin with https:// (http:// only on this machine)`);
  }
  return url.origin;
}

/** A path of the configured address, without a query: it can never name another address. */
function pathOf(value: unknown, what: string): string {
  const fits = typeof value === 'string' && /^\/(?![\\/])[\x21-\x7e]{0,299}$/.test(value);
  if (!fits || URL.parse(value, 'https://xype.invalid')?.href !== `https://xype.invalid${value}`) {
    fail(`${what} must be a path like /login`);
  }
  if (/[?#]/.test(value)) fail(`${what} must be a path without a query`);
  return value;
}

function lineOf(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim() !== value || !/^[^\p{C}]{1,100}$/u.test(value)) {
    fail(`${what} must be a text of 1 to 100 characters on one line`);
  }
  return value;
}

const NUMBER = '{number}';

/** The address of one pull request, held to the rules of every other address. */
export function previewAddress({ address }: PreviewConfig, number: number): string {
  return checkedOrigin(address.replace(NUMBER, String(number)), 'verify.preview.address');
}

function previewOf(value: unknown): PreviewConfig {
  const what = 'verify.preview';
  if (!isRecord(value) || !onlyKeys(value, ['address', 'version'])) {
    fail(`${what} must have the fields address and version`);
  }
  const { address, version } = value;
  if (typeof address !== 'string') fail(`${what}.address must be a text`);
  const host = /^https:\/\/([^/:]*)/.exec(address)?.[1] ?? '';
  const own = host.split('.').slice(0, -2).join('.');
  const rest = address.replace(NUMBER, '');
  if (/[{}]/.test(rest) || (rest !== address && !own.includes(NUMBER))) {
    fail(`${what}.address may hold ${NUMBER} once, before the last two parts of its host`);
  }
  const preview = { address, version: pathOf(version, `${what}.version`) };
  previewAddress(preview, 1);
  return preview;
}

function signInOf(value: unknown): SignInConfig {
  const what = 'verify.sign_in';
  if (!isRecord(value) || !onlyKeys(value, ['path', 'user', 'password', 'button', 'done'])) {
    fail(`${what} must have the fields path, user, password, button and done`);
  }
  const line = (name: string): string => lineOf(value[name], `${what}.${name}`);
  return {
    path: pathOf(value.path, `${what}.path`),
    user: line('user'),
    password: line('password'),
    button: line('button'),
    done: line('done'),
  };
}

function verifyOf(value: unknown): VerifyConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !onlyKeys(value, ['address', ...LIMIT_KEYS, 'preview', 'sign_in'])) {
    fail('verify has unknown fields');
  }
  return {
    address: checkedOrigin(value.address),
    ...limitsOf(value, 'verify'),
    ...(value.preview !== undefined && { preview: previewOf(value.preview) }),
    ...(value.sign_in !== undefined && { signIn: signInOf(value.sign_in) }),
  };
}

function exploreOf(value: unknown, verify: VerifyConfig | undefined): ExploreConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !onlyKeys(value, [...LIMIT_KEYS, 'max_minutes', 'max_proposals'])) {
    fail('explore has unknown fields');
  }
  if (verify === undefined) fail('explore needs the block "verify", which names the address');
  return {
    ...limitsOf(value, 'explore'),
    maxMinutes: integer(
      value.max_minutes,
      EXPLORER.minMinutes,
      EXPLORER.maxMinutes,
      'explore.max_minutes',
    ),
    maxProposals: integer(value.max_proposals, 1, EXPLORER.maxProposals, 'explore.max_proposals'),
  };
}

function retroOf(value: unknown): RetroConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !onlyKeys(value, [...LIMIT_KEYS, 'max_proposals'])) {
    fail('retro has unknown fields');
  }
  return {
    ...limitsOf(value, 'retro'),
    maxProposals: integer(value.max_proposals, 1, RETRO.maxProposals, 'retro.max_proposals'),
  };
}

/** A config from before the triage has no such block. */
function triageOf(value: unknown = PROJECT_DEFAULTS.triage): TriageConfig {
  if (!isRecord(value) || !onlyKeys(value, [...LIMIT_KEYS, 'max_reports'])) {
    fail('triage has unknown fields');
  }
  return {
    ...limitsOf(value, 'triage'),
    maxReports: integer(value.max_reports, 1, TRIAGE.maxReports, 'triage.max_reports'),
  };
}

/** Atlassian's own addresses only: a person's sign-in goes there. */
const SITE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,19}$/;

export const isJiraSite = (value: unknown): value is string =>
  typeof value === 'string' && SITE.test(value);
export const isJiraProject = (value: unknown): value is string =>
  typeof value === 'string' && PROJECT_KEY.test(value);

export const MOMENTS = ['started', 'review', 'finished'] as const;

function jiraStates(value: unknown): JiraStates {
  if (!isRecord(value) || !onlyKeys(value, MOMENTS)) {
    fail(`jira.states may have only the fields ${MOMENTS.join(', ')}`);
  }
  for (const id of Object.values(value)) {
    if (typeof id !== 'string' || !/^[0-9]{1,20}$/.test(id)) {
      fail('jira.states holds the ids of statuses, like "10001"');
    }
  }
  return value;
}

function jiraPlace(value: unknown): JiraPlace {
  if (!isRecord(value) || !onlyKeys(value, ['site', 'project', 'states'])) {
    fail('jira must have the fields site and project');
  }
  const { site, project } = value;
  if (!isJiraSite(site)) {
    fail('jira.site must be an address like https://acme.atlassian.net');
  }
  if (!isJiraProject(project)) {
    fail('jira.project must be the key of a Jira project, like ABC');
  }
  const { states } = value;
  return { site, project, ...(states !== undefined && { states: jiraStates(states) }) };
}

const JOB_KEYS = ['max_turns', 'max_budget_usd', 'max_minutes', 'max_corrections'];

/** A config from before there were limits for a whole job has no such block. */
function jobOf(value: unknown = PROJECT_DEFAULTS.job): JobLimits {
  if (!isRecord(value) || !onlyKeys(value, JOB_KEYS)) {
    fail(`job must have the fields ${JOB_KEYS.join(', ')}`);
  }
  return {
    maxTurns: integer(value.max_turns, 1, JOBS.maxJobTurns, 'job.max_turns'),
    maxBudgetUsd: budget(value.max_budget_usd, 'job.max_budget_usd', JOBS.maxJobBudgetUsd),
    maxMinutes: integer(value.max_minutes, 1, JOBS.maxJobMinutes, 'job.max_minutes'),
    maxCorrections: integer(value.max_corrections, 0, JOBS.maxCorrections, 'job.max_corrections'),
  };
}

const KEYS = [
  'pack',
  'parallel_jobs',
  'review_rounds',
  'job',
  'stages',
  'verify',
  'explore',
  'retro',
  'triage',
  'jira',
];

/** Validates `.factory/config.json`; errors name the problem, never the file's content. */
export function parseFactoryConfig(text: string): FactoryConfig {
  if (Buffer.byteLength(text, 'utf8') > DOCUMENTS.maxConfigBytes) fail('the file is too large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail('the file is not JSON');
  }
  if (!isRecord(value) || !onlyKeys(value, KEYS)) fail('unknown or missing top-level fields');
  if (typeof value.pack !== 'string' || !VERSION.test(value.pack)) {
    fail('pack must be a version like 1.2.3');
  }
  const verify = verifyOf(value.verify);
  return {
    pack: value.pack,
    parallelJobs: integer(value.parallel_jobs, 1, JOBS.maxParallel, 'parallel_jobs'),
    reviewRounds: integer(value.review_rounds, 1, JOBS.maxReviewRounds, 'review_rounds'),
    job: jobOf(value.job),
    stages: stagesOf(value.stages),
    verify,
    explore: exploreOf(value.explore, verify),
    retro: retroOf(value.retro),
    triage: triageOf(value.triage),
    jira: value.jira === undefined ? undefined : jiraPlace(value.jira),
  };
}
