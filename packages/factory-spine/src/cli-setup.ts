import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { overlayFiles, type OverlayFile } from 'factory-pack';

import { checksScript, isUnfilled, typedScript } from '#spine/checks-script.ts';
import { tryChecks } from '#spine/checks-trial.ts';
import type { FactoryCommand } from '#spine/cli-run.ts';
import { detectChecks, type Detected } from '#spine/detect-checks.ts';
import { FactoryError, GitError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny, readIfAny } from '#spine/fs-paths.ts';
import { git, gitValue } from '#spine/git.ts';
import { initProject } from '#spine/init.ts';
import { FACTORY_LABEL } from '#spine/issues.ts';
import { printable } from '#spine/printable.ts';
import { projectFiles } from '#spine/project-files.ts';
import { readiness, type Need } from '#spine/readiness.ts';
import { Worktrees } from '#spine/worktrees.ts';

const CHECKS = 'checks.sh';
const LOG_LINES = 40;

/** Jobs read `.factory/` from the top of a commit, so it has to be the top of the project. */
async function assertUsable(root: string): Promise<void> {
  let prefix: string;
  try {
    prefix = await gitValue(root, ['rev-parse', '--show-prefix']);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw new FactoryError('this folder is not a git repository yet: run `git init` and commit');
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

/** `.factory/` with the checks found in the project, or the template that fails on purpose. */
export async function overlayFor(
  root: string,
): Promise<Detected & { readonly script: string | undefined }> {
  try {
    const detected = await detectChecks(await projectFiles(root));
    const { found } = detected;
    return { ...detected, script: found.length === 0 ? undefined : checksScript(found) };
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    return { found: [], leftOut: [], script: undefined };
  }
}

/** The pack's files for a new overlay, with `script` as its checks. */
export function overlayWith(script: string | undefined): readonly OverlayFile[] {
  return overlayFiles().map((file) =>
    file.name === CHECKS && script !== undefined ? { ...file, content: script } : file,
  );
}

/** What was found, for the person to agree to; otherwise the commands they type. */
async function chooseChecks({ root, wiring, out }: FactoryCommand): Promise<string | undefined> {
  const detected = await overlayFor(root);
  describeChecks(detected).forEach(out);
  if (detected.script === undefined) out('No known way to check this project was found.');
  else if (await wiring.confirm('Check every build with these commands? [y/N] ')) {
    return detected.script;
  }
  return typedScript(
    await wiring.ask(
      'Which commands check this project? One per line, each run from the project\u2019s folder',
    ),
  );
}

/** The project's own `checks.sh`; undefined while it is missing or still the template. */
async function ownChecks(path: string): Promise<string | undefined> {
  const info = await lstatIfAny(path);
  if (info !== undefined && !info.isFile()) throw new UnsafePathError(path);
  const text = await readIfAny(path);
  return text === undefined || isUnfilled(text) ? undefined : text;
}

/**
 * Writes what is missing in `.factory/` and keeps its jobs out of git, also after a setup
 * that was cut off. Files a person has filled in are never touched.
 */
async function settle(command: FactoryCommand): Promise<string> {
  const { root, out } = command;
  const place = (name: string): string => join(root, '.factory', name);
  const own = await ownChecks(place(CHECKS));
  if (own !== undefined) {
    out('This project\u2019s checks.sh:');
    out(printable(own.trimEnd()));
  }
  const script = own ?? (await chooseChecks(command));
  // Still the template, which holds nothing of the person's.
  if (own === undefined && script !== undefined) await rm(place(CHECKS), { force: true });
  const missing: OverlayFile[] = [];
  for (const file of overlayWith(script)) {
    if ((await lstatIfAny(place(file.name))) === undefined) missing.push(file);
  }
  for (const path of await initProject(root, missing)) out(`wrote ${path}`);
  return script ?? '';
}

/** Tries the checks after a yes; false when they fail. */
async function trial(command: FactoryCommand): Promise<boolean> {
  const { out, wiring } = command;
  const question =
    'Try the checks now, on a clean copy of the current commit? It runs this project\u2019s ' +
    'own code and costs nothing. Do not commit meanwhile. [y/N] ';
  if (!(await wiring.confirm(question))) {
    out('The checks were not tried.');
    return true;
  }
  out('Trying the checks; this can take minutes. Ctrl+C stops them.');
  const result = await tryChecks(command);
  if (result.passed) {
    out(`The checks pass (${String(Math.round(result.durationMs / 1000))} s).`);
    return true;
  }
  out(printable(result.log.trimEnd().split('\n').slice(-LOG_LINES).join('\n')));
  out(
    `The checks ${result.timedOut ? 'took too long' : 'fail'} before any change. Fix the ` +
      'project or .factory/checks.sh, commit it, then run setup again: no build could pass them.',
  );
  return false;
}

/** Creates the label after a yes; true when it is there now. */
async function offerLabel({ root, out, wiring }: FactoryCommand): Promise<boolean> {
  const { name } = await wiring.host(root);
  const question = `Create the label ${FACTORY_LABEL} in ${name}? [y/N] `;
  if (!(await wiring.confirm(question))) return false;
  try {
    const source = await wiring.issues(root);
    await source.addLabel(FACTORY_LABEL, 'The XYPE factory works on this issue.', wiring.signal);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    out(`The label was not created: ${error.message}`);
    return false;
  }
  out(`Created the label ${FACTORY_LABEL}.`);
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
  if (!interactive) throw new FactoryError('setup needs a person at an interactive terminal');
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
    out('Not ready yet. Do what is listed above, then run setup again.');
    return 1;
  }
  out(`Ready. Give a GitHub issue the label ${FACTORY_LABEL} and start a job from it.`);
  return 0;
}
