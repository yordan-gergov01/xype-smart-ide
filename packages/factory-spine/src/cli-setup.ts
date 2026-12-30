import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { overlayFiles, type OverlayFile } from 'factory-pack';
import { JOBS, PROJECT } from 'xype-config';

import { boxJson, dockerfileFor, dockerfileFrom, isImage } from '#spine/box-setup.ts';
import {
  checksScript,
  installScript,
  isUnfilled,
  typedInstall,
  typedScript,
} from '#spine/checks-script.ts';
import { hasImage } from '#spine/job-base.ts';
import { tryChecks } from '#spine/checks-trial.ts';
import type { FactoryCommand } from '#spine/cli-run.ts';
import { detectChecks, type Detected } from '#spine/detect-checks.ts';
import { FactoryError, GitError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny, readIfAny } from '#spine/fs-paths.ts';
import { git, gitValue } from '#spine/git.ts';
import { initProject } from '#spine/init.ts';
import { printable } from '#spine/printable.ts';
import { projectFiles } from '#spine/project-files.ts';
import { readiness, type Need } from '#spine/readiness.ts';
import { Worktrees } from '#spine/worktrees.ts';

const CHECKS = 'checks.sh';
const DOCKERFILE = 'box.Dockerfile';
const INSTALL_FILE = 'install.sh';

/** Jobs read `.factory/` from the top of a commit, so it has to be the top of the project. */
async function assertUsable(root: string): Promise<void> {
  let prefix: string;
  try {
    prefix = await gitValue(root, ['rev-parse', '--show-prefix']);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw new FactoryError('this folder is not a git repository yet: make it one, and commit');
  }
  if (prefix !== '') {
    throw new FactoryError('this folder is inside a git repository: open its top folder instead');
  }
  const first = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], { okCodes: [1] });
  if (first.code !== 0) throw new FactoryError('this repository has no commit yet: make one first');
}

/** What is run where and what is not checked, one line each. */
export function describeChecks({ found, leftOut }: Detected): readonly string[] {
  const lines = found.map(({ dir, toolchain, checks, tests }) => {
    const where = dir === '' ? '' : `${dir}: `;
    return `  ${where}${toolchain}: ${checks.join(', ')}${tests ? '' : ' (no tests found)'}`;
  });
  return [
    ...(lines.length > 0 ? ['Found in this project:', ...lines] : []),
    ...(leftOut.length > 0 ? [`  Not checked: ${leftOut.join(', ')}`] : []),
  ];
}

/** What setup writes besides the pack's own files; undefined keeps the template. */
export interface Scripts {
  readonly 'checks.sh'?: string | undefined;
  readonly 'install.sh'?: string | undefined;
  readonly 'box.Dockerfile'?: string | undefined;
  readonly 'box.json'?: string | undefined;
}

/** The files for the checks and the box found in the project; none when nothing was found. */
export async function overlayFor(root: string): Promise<Detected & { readonly files: Scripts }> {
  try {
    const detected = await detectChecks(await projectFiles(root));
    const { found } = detected;
    if (found.length === 0) return { ...detected, files: {} };
    const files = {
      'checks.sh': checksScript(found),
      'install.sh': installScript(found),
      'box.Dockerfile': dockerfileFor(found),
      'box.json': boxJson(found),
    };
    return { ...detected, files };
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    return { found: [], leftOut: [], files: {} };
  }
}

/** The pack's files for a new overlay, with these in place of the templates. */
export function overlayWith(files: Scripts): readonly OverlayFile[] {
  const own = new Map(Object.entries(files) as [string, string | undefined][]);
  return overlayFiles().map((file) => ({ ...file, content: own.get(file.name) ?? file.content }));
}

/** What was found, for the person to agree to; otherwise what they type. */
async function chooseChecks({ wiring, out }: FactoryCommand, detected: Found): Promise<Scripts> {
  describeChecks(detected).forEach(out);
  if (detected.found.length > 0) out('With a no you type your own commands next.');
  if (detected.found.length === 0) out('No known way to check this project was found.');
  else if (await wiring.confirm('Check every build with these commands? [y/N] ')) {
    return detected.files;
  }
  const checks = typedScript(
    await wiring.ask(
      'Which commands check this project? One per line, each run from the project\u2019s folder',
    ),
  );
  if (checks === undefined) return {};
  const install = await wiring.ask(
    'Which commands install the libraries it needs? They run first; the checks have no internet',
  );
  return { ...detected.files, 'checks.sh': checks, 'install.sh': typedInstall(install) };
}

/** The image of the box, asked for only when the project's files do not say it. */
async function chooseImage({ wiring, out }: FactoryCommand): Promise<string | undefined> {
  const image = await wiring.ask(
    'Which Docker image has the tools of this project, for example node:24-bookworm or ' +
      'buildpack-deps:bookworm? It also needs sh and git',
  );
  if (isImage(image)) return dockerfileFrom(image);
  out('No image was named: fill in .factory/box.Dockerfile before the first job.');
  return undefined;
}

type Found = Awaited<ReturnType<typeof overlayFor>>;

/** A file of the project's own; undefined while it is missing or still the template. */
async function ownFile(
  path: string,
  unfilled: (text: string) => boolean,
): Promise<string | undefined> {
  const info = await lstatIfAny(path);
  if (info !== undefined && !info.isFile()) throw new UnsafePathError(path);
  const text = await readIfAny(path);
  return text === undefined || unfilled(text) ? undefined : text;
}

interface Settled {
  readonly checks: string | undefined;
  readonly files: Scripts;
  /** Files that are still the template, which hold nothing of the person's. */
  readonly replaced: readonly (keyof Scripts)[];
}

/** Keeps what the person filled in and asks for the rest. */
async function settled(
  command: FactoryCommand,
  own: { readonly checks: string | undefined; readonly image: string | undefined },
): Promise<Settled> {
  const detected = await overlayFor(command.root);
  if (own.checks !== undefined) {
    command.out('This project\u2019s checks.sh:');
    command.out(printable(own.checks.trimEnd()));
  }
  const chosen = own.checks === undefined ? await chooseChecks(command, detected) : detected.files;
  const checks = own.checks ?? chosen[CHECKS];
  if (checks === undefined) return { checks, files: chosen, replaced: [] };
  const scripts = own.checks === undefined ? ([CHECKS, INSTALL_FILE] as const) : [];
  if (own.image !== undefined) return { checks, files: chosen, replaced: scripts };
  const dockerfile = chosen[DOCKERFILE] ?? (await chooseImage(command));
  if (dockerfile === undefined) return { checks, files: chosen, replaced: scripts };
  const files = { ...chosen, [DOCKERFILE]: dockerfile };
  return { checks, files, replaced: [...scripts, DOCKERFILE] };
}

/**
 * Writes what is missing in `.factory/` and keeps its jobs out of git, also after a setup
 * that was cut off. Files a person has filled in are never touched.
 */
async function settle(command: FactoryCommand): Promise<string> {
  const { root, out } = command;
  const place = (name: string): string => join(root, '.factory', name);
  const { checks, files, replaced } = await settled(command, {
    checks: await ownFile(place(CHECKS), isUnfilled),
    image: await ownFile(place(DOCKERFILE), (text) => !hasImage(text)),
  });
  for (const name of replaced) await rm(place(name), { force: true });
  const missing: OverlayFile[] = [];
  for (const file of overlayWith(files)) {
    if ((await lstatIfAny(place(file.name))) === undefined) missing.push(file);
  }
  for (const path of await initProject(root, missing)) out(`wrote ${path}`);
  return checks ?? '';
}

/** Tries the checks after a yes; false when they fail. */
async function trial(command: FactoryCommand): Promise<boolean> {
  const { out, wiring } = command;
  const question =
    'Try the checks now, on a copy of the current commit in a closed Docker box? It costs ' +
    'nothing; the first time takes minutes. Do not commit meanwhile. [y/N] ';
  if (!(await wiring.confirm(question))) {
    out('The checks were not tried.');
    return true;
  }
  out('Trying the checks; this can take minutes.');
  const result = await tryChecks(command);
  if (result.passed) {
    out(`The checks pass (${String(Math.round(result.durationMs / 1000))} s).`);
    return true;
  }
  out(printable(result.log.trimEnd().split('\n').slice(-PROJECT.trialLogLines).join('\n')));
  out(
    `The checks ${result.timedOut ? 'took too long' : 'fail'} before any change. Fix the ` +
      'project or .factory/checks.sh, commit it, then run setup again: no build could pass them. ' +
      'They have no internet: what installs libraries belongs in .factory/install.sh.',
  );
  return false;
}

/** Creates the label after a yes; true when it is there now. */
async function offerLabel({ root, out, wiring }: FactoryCommand): Promise<boolean> {
  const { name } = await wiring.host(root);
  const question = `Create the label ${JOBS.label} in ${name}? [y/N] `;
  if (!(await wiring.confirm(question))) return false;
  try {
    const source = await wiring.issues(root);
    await source.addLabel(JOBS.label, 'The XYPE factory works on this issue.', wiring.signal);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    out(`The label was not created: ${error.message}`);
    return false;
  }
  out(`Created the label ${JOBS.label}.`);
  return true;
}

function describeNeed({ name, fix, optional }: Need): string {
  if (fix === undefined) return `  ok     ${name}`;
  return `  ${optional === true ? 'note ' : 'to do'}  ${name}: ${fix}`;
}

/**
 * `setup`: takes a project from nothing to ready for its first job, and says what is still
 * missing. It spends nothing, commits nothing and may be run again at any time.
 */
export async function setUpProject(command: FactoryCommand): Promise<number> {
  const { root, out, wiring, interactive } = command;
  if (!interactive) throw new FactoryError('setup needs a person');
  await assertUsable(root);
  const checks = await settle(command);
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const needs = await readiness(root, trees, wiring);
  needs.map(describeNeed).forEach(out);
  let open = needs.filter(({ fix, optional }) => fix !== undefined && optional !== true);
  if (open.some(({ label }) => label === true) && (await offerLabel(command))) {
    open = open.filter(({ label }) => label !== true);
  }
  const passes = checks === '' || (await trial(command));
  if (open.length > 0 || !passes) {
    const left = [...open.map(({ name }) => name), ...(passes ? [] : ['checks that pass'])];
    out(`Not ready yet: ${left.join(', ')}. Do what is listed above, then run setup again.`);
    return 1;
  }
  out(`Ready. Give a GitHub issue the label ${JOBS.label} and start a job from it.`);
  return 0;
}
