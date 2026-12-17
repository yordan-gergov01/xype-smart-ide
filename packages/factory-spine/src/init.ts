import { appendFile, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { OverlayFile } from 'factory-pack';

import {
  OverlayExistsError,
  OverlayIgnoredError,
  ProjectNotFoundError,
  UnsafePathError,
} from '#spine/errors.ts';
import { codeOf, lstatIfAny, writeNew } from '#spine/fs-paths.ts';

const IGNORE_LINE = '.factory/jobs/';

const lines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim());

/** True when a `.gitignore` line already ignores the jobs folder. */
const ignoresJobs = (text: string): boolean =>
  lines(text).some((line) => /^\/?\.factory\/jobs\/?(\*\*?)?$/.test(line));

/** True when a line ignores all of `.factory`, which would keep the overlay out of git. */
const ignoresOverlay = (text: string): boolean =>
  lines(text).some((line) => /^\/?\.factory\/?(\*\*?)?$/.test(line));

/** The project folder with links resolved: a project may itself live behind a link. */
async function projectRoot(root: string): Promise<string> {
  try {
    return await realpath(root);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') throw new ProjectNotFoundError(root);
    throw error;
  }
}

/** Reads `.gitignore`, or '' when there is none; a link or folder there is refused. */
async function gitignoreText(root: string): Promise<string> {
  const path = join(root, '.gitignore');
  const info = await lstatIfAny(path);
  if (info === undefined) return '';
  if (info.isSymbolicLink() || !info.isFile()) throw new UnsafePathError(path);
  return readFile(path, 'utf8');
}

/** Checks every target first, so a refusal leaves the project untouched. */
async function checkTargets(root: string, files: readonly OverlayFile[]): Promise<string> {
  const info = await lstatIfAny(root);
  if (info === undefined || !info.isDirectory()) throw new ProjectNotFoundError(root);
  const factory = join(root, '.factory');
  const dir = await lstatIfAny(factory);
  if (dir !== undefined && (dir.isSymbolicLink() || !dir.isDirectory())) {
    throw new UnsafePathError(factory);
  }
  for (const file of files) {
    const path = join(factory, file.name);
    if ((await lstatIfAny(path)) !== undefined) throw new OverlayExistsError(path);
  }
  const ignore = await gitignoreText(root);
  if (ignoresOverlay(ignore)) throw new OverlayIgnoredError(join(root, '.gitignore'));
  return ignore;
}

async function ignoreJobs(root: string, text: string): Promise<string | undefined> {
  if (ignoresJobs(text)) return undefined;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lead = text === '' || text.endsWith('\n') ? '' : eol;
  const comment = '# XYPE factory jobs (specs, reviews, job state)';
  const path = join(root, '.gitignore');
  await appendFile(path, `${lead}${eol}${comment}${eol}${IGNORE_LINE}${eol}`);
  return path;
}

/** Writes the overlay files; on a failure removes what it wrote, so `init` can run again. */
async function writeOverlay(factory: string, files: readonly OverlayFile[]): Promise<string[]> {
  const made = (await lstatIfAny(factory)) === undefined;
  await mkdir(factory, { recursive: true });
  const written: string[] = [];
  try {
    for (const file of files) {
      const path = join(factory, file.name);
      await writeNew(path, file.content, file.executable ? 0o755 : 0o644);
      written.push(path);
    }
  } catch (error) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    if (made) await rm(factory, { recursive: true, force: true });
    throw error;
  }
  return written;
}

/**
 * Writes a new `.factory/` overlay from the pack's files and makes git ignore its jobs.
 * Refuses, writing nothing, when any overlay file exists, a path is a link, or
 * `.gitignore` would hide the overlay. Returns the paths it created or changed.
 */
export async function initProject(given: string, files: readonly OverlayFile[]): Promise<string[]> {
  const root = await projectRoot(given);
  const ignore = await checkTargets(root, files);
  const written = await writeOverlay(join(root, '.factory'), files);
  const changed = await ignoreJobs(root, ignore);
  return changed === undefined ? written : [...written, changed];
}
