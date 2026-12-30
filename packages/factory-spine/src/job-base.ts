import {
  AGENT_NAMES,
  agentPrompt,
  defaultRiskRules,
  type AgentName,
  type RiskRule,
} from 'factory-pack';
import { DOCUMENTS } from 'xype-config';

import type { BoxFiles } from '#spine/box/box.ts';
import { parseBoxSettings } from '#spine/box/settings.ts';
import { isUnfilled } from '#spine/checks-script.ts';
import { ConfigInvalidError, FactoryError, GateRefusedError } from '#spine/errors.ts';
import { parseFactoryConfig, type FactoryConfig } from '#spine/factory-config.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import { parseRiskRules } from '#spine/risk.ts';
import type { Worktrees } from '#spine/worktrees.ts';

/** What a job runs with, all read from its base commit, never from a worktree. */
export interface JobBase {
  readonly sha: string;
  readonly config: FactoryConfig;
  /** The pack's rules followed by the overlay's: overlay rules only add. */
  readonly rules: readonly RiskRule[];
  /** Absolute path of the base copy of `checks.sh`, outside the worktree. */
  readonly checksFile: string;
  /** The same for `deep-checks.sh`, when the project has filled one in. */
  readonly deepChecksFile: string | undefined;
}

/** What describes the box: the image, the install, and the commands an agent may run. */
export const BOX_FILES = ['box.Dockerfile', 'install.sh', 'box.json'] as const;

/** A script for the box: git on Windows can write it with line ends its shell stumbles over. */
export const unixText = (text: string): string => text.replaceAll('\r\n', '\n');

/** Whether `box.Dockerfile` says what to start from. */
export const hasImage = (dockerfile: string): boolean => /^\s*FROM\s/im.test(dockerfile);

/** Where a job keeps its copy: the names in a job's folder are lowercase. */
const baseCopy = (name: string): string => `base/${name.toLowerCase()}`;

/** The box from its three files; FactoryError while one is missing or not filled in. */
export async function boxFiles(
  read: (name: (typeof BOX_FILES)[number]) => Promise<string | undefined>,
): Promise<BoxFiles> {
  const [dockerfile, install, settings] = await Promise.all(BOX_FILES.map(read));
  if (dockerfile === undefined || install === undefined || settings === undefined) {
    throw new FactoryError(
      `the project does not say yet how its closed box is made (.factory/${BOX_FILES.join(', ')}); run setup`,
    );
  }
  if (!hasImage(dockerfile)) {
    throw new FactoryError('.factory/box.Dockerfile does not say yet what to start FROM');
  }
  return { dockerfile, install: unixText(install), settings: parseBoxSettings(settings) };
}

const SHA_FILE = 'base/sha';

/**
 * The committed settings a job needs. Refused while nobody has said how the project is
 * checked: every build would be paid for and then fail the gate.
 */
export async function committedOverlay(
  trees: Worktrees,
  sha: string,
): Promise<{ readonly config: string; readonly checks: string }> {
  const config = await trees.readAtBase(sha, '.factory/config.json');
  const checks = await trees.readAtBase(sha, '.factory/checks.sh');
  if (config === undefined || checks === undefined) {
    throw new FactoryError(
      'the project has no committed .factory/config.json and checks.sh; run setup',
    );
  }
  if (isUnfilled(checks)) {
    throw new FactoryError(
      '.factory/checks.sh does not say yet how this project is checked; run setup',
    );
  }
  await boxFiles((name) => trees.readAtBase(sha, `.factory/${name}`));
  return { config, checks };
}

/**
 * On a job's first run: records the project's current commit as the base and copies the
 * committed overlay (`config.json`, `risk.json`, the scripts, the box's files, `agents/*.md`)
 * of that commit into `base/` (`chosen` instead of the current commit when given). Later runs keep the
 * first copy. Returns the base commit.
 */
export async function snapshotBase(
  folder: JobFolder,
  trees: Worktrees,
  id: string,
  chosen?: string,
): Promise<string> {
  const known = await folder.read(id, SHA_FILE);
  if (known !== undefined) return known.trim();
  // `base/sha` is written last: without it, anything in `base/` is from an interrupted try.
  await folder.removeDir(id, 'base');
  const sha = chosen ?? (await trees.projectHead());
  const at = (file: string): Promise<string | undefined> =>
    trees.readAtBase(sha, `.factory/${file}`);
  const { config, checks } = await committedOverlay(trees, sha);
  parseFactoryConfig(config);
  await folder.write(id, 'base/config.json', config);
  await folder.write(id, 'base/checks.sh', checks);
  for (const name of BOX_FILES) await folder.write(id, baseCopy(name), (await at(name)) ?? '');
  const deep = await at('deep-checks.sh');
  if (deep !== undefined) await folder.write(id, 'base/deep-checks.sh', deep);
  const risk = await at('risk.json');
  if (risk !== undefined) {
    parseRiskRules(risk);
    await folder.write(id, 'base/risk.json', risk);
  }
  const names = new Set(await trees.listAtBase(sha, '.factory/agents'));
  for (const agent of AGENT_NAMES.filter((name) => names.has(`${name}.md`))) {
    const text = (await at(`agents/${agent}.md`)) ?? '';
    if (text.length > DOCUMENTS.maxAgentNotes)
      throw new ConfigInvalidError(`agents/${agent}.md is too large`);
    await folder.write(id, `base/agents/${agent}.md`, text);
  }
  await folder.write(id, SHA_FILE, `${sha}\n`);
  return sha;
}

/** The job's base, as `snapshotBase` recorded it. */
export async function loadBase(folder: JobFolder, id: string): Promise<JobBase> {
  const sha = (await folder.read(id, SHA_FILE))?.trim();
  const config = await folder.read(id, 'base/config.json');
  if (sha === undefined || config === undefined) {
    throw new ConfigInvalidError('the job has no base copy of the overlay');
  }
  const risk = await folder.read(id, 'base/risk.json');
  if ((await folder.read(id, 'base/checks.sh')) === undefined) {
    throw new GateRefusedError('the job has no base copy of checks.sh');
  }
  const deep = await folder.read(id, 'base/deep-checks.sh');
  const hasDeep = deep !== undefined && !isUnfilled(deep, 'deep-checks.sh');
  return {
    sha,
    config: parseFactoryConfig(config),
    rules: [...defaultRiskRules(), ...(risk === undefined ? [] : parseRiskRules(risk))],
    checksFile: folder.path(id, 'base/checks.sh'),
    deepChecksFile: hasDeep ? folder.path(id, 'base/deep-checks.sh') : undefined,
  };
}

/**
 * The closed box the job's commands run in, from its base copy. Read only by the stages that
 * need it: a job from before the box can still be merged, verified and closed.
 */
export async function loadBox(folder: JobFolder, id: string): Promise<BoxFiles> {
  const files = await Promise.all(BOX_FILES.map((name) => folder.read(id, baseCopy(name))));
  if (files.includes(undefined)) {
    throw new FactoryError(
      `${id} began before the project had a closed box and keeps its first settings; ` +
        'cancel it and start the issue again',
    );
  }
  return boxFiles((name) => Promise.resolve(files[BOX_FILES.indexOf(name)]));
}

/**
 * Writes the agent's system prompt file: the pack's prompt, then the project's text from
 * the base copy, appended and never replacing it. Returns its absolute path.
 */
export async function promptText(folder: JobFolder, id: string, agent: AgentName): Promise<string> {
  return withNotes(agent, await folder.read(id, `base/agents/${agent}.md`));
}

/** The pack's prompt with the project's notes for the agent after it. */
export function withNotes(agent: AgentName, notes = ''): string {
  const project = notes.trim() === '' ? '' : `\n## Project notes\n\n${notes}`;
  return `${agentPrompt(agent)}${project}`;
}
