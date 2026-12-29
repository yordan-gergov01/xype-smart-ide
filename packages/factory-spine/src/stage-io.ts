import { mkdir, open, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { DOCUMENTS } from 'xype-config';

import { DocumentRefusedError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';

/** What an output's first line must be; the captured word is what the spine acts on. */
export const FIRST_LINE = {
  decision: /^DECISION: (accept|needs-info|reject)$/,
  verdict: /^VERDICT: (PASS|CHANGES)$/,
  band: /^BAND: (low|medium|high)$/,
  tests: /^TESTS: (WRITTEN|NONE)$/,
  dispute: /^DISPUTE: (TESTS)$/,
  title: /^# (\S.*)$/,
  any: /^([^]*)$/,
} as const;
export type FirstLine = keyof typeof FIRST_LINE;
/** Longer than any verdict with marks around it; it also bounds the trimming. */
const MAX_KEYED_LINE = 200;
const KEYED: ReadonlySet<FirstLine> = new Set(['decision', 'verdict', 'band', 'tests', 'dispute']);

export interface StageOutput {
  readonly text: string;
  /** The first line's captured word (`accept`, `PASS`, `high`, …). */
  readonly word: string;
}

const IN = '.xype-in';
const OUT = '.xype-out';
/** Input names: lowercase files, at most one folder deep. */
const INPUT_NAME = /^([a-z0-9-]+\/)?[a-z0-9][a-z0-9.-]*$/;

/** Removes a path without following it: a link is unlinked, never entered. */
async function removeTree(path: string): Promise<void> {
  const info = await lstatIfAny(path);
  if (info === undefined) return;
  if (info.isSymbolicLink() || !info.isDirectory()) await unlink(path);
  else await rm(path, { recursive: true, force: true });
}

/**
 * Empties both exchange folders of a worktree and writes the stage's inputs. Whatever an
 * agent left there before is never trusted or kept.
 */
export async function prepareExchange(
  worktree: string,
  inputs: Readonly<Record<string, string>>,
): Promise<void> {
  await clearExchange(worktree);
  await mkdir(join(worktree, IN));
  await mkdir(join(worktree, OUT));
  for (const [name, text] of Object.entries(inputs)) {
    if (!INPUT_NAME.test(name)) throw new UnsafePathError(name);
    const path = join(worktree, IN, ...name.split('/'));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, { flag: 'wx' });
  }
}

export async function clearExchange(worktree: string): Promise<void> {
  await removeTree(join(worktree, IN));
  await removeTree(join(worktree, OUT));
}

function fail(file: string, problem: string, text?: string): never {
  throw new DocumentRefusedError(`the agent's ${file} ${problem}`, text);
}

/**
 * The file's text after the file checks; the first line is checked by the caller. The
 * file is read through one handle whose real path is inside the worktree, so a process
 * the agent left behind cannot swap in a link between the checks and the read.
 */
async function checkedText(worktree: string, file: string): Promise<string> {
  const path = await checkedPath(worktree, file);
  const handle = await open(path, 'r');
  try {
    const [real, inside, stats, now] = await Promise.all([
      realpath(path),
      realpath(worktree),
      handle.stat(),
      lstatIfAny(path),
    ]);
    // The opened file must still be the one at the path: a swap to a link and back
    // between the checks and `open` leaves a handle on another file.
    if (
      now === undefined ||
      now.isSymbolicLink() ||
      now.ino !== stats.ino ||
      now.dev !== stats.dev
    ) {
      fail(file, 'changed while it was read');
    }
    // A hard link (nlink > 1) could carry in a file the agent may not read itself.
    if (real !== join(inside, OUT, file) || !stats.isFile() || stats.nlink > 1) {
      fail(file, 'is not a regular file');
    }
    if (stats.size === 0 || stats.size > DOCUMENTS.maxAgentOutput)
      fail(file, 'is empty or too large');
    return decode(file, await handle.readFile());
  } finally {
    await handle.close();
  }
}

/** `.xype-out/<file>` when the folder and the file are real, never links. */
async function checkedPath(worktree: string, file: string): Promise<string> {
  const dir = await lstatIfAny(join(worktree, OUT));
  if (dir === undefined || dir.isSymbolicLink() || !dir.isDirectory()) {
    fail(file, 'is missing: .xype-out/ is not a folder');
  }
  const path = join(worktree, OUT, file);
  const info = await lstatIfAny(path);
  if (info === undefined) fail(file, 'is missing');
  if (info.isSymbolicLink() || !info.isFile()) fail(file, 'is not a regular file');
  return path;
}

function decode(file: string, bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail(file, 'is not UTF-8 text');
  }
}

/**
 * Reads `.xype-out/<file>` and checks it: a real file in a real folder, not empty, at most
 * `DOCUMENTS.maxAgentOutput`, UTF-8, with the first line `expect` requires.
 */
export async function readOutput(
  worktree: string,
  file: string,
  expect: FirstLine,
): Promise<StageOutput> {
  const text = await checkedText(worktree, file);
  const word = firstWord(text, expect);
  if (word === undefined) fail(file, `does not start with the required line (${expect})`, text);
  return { text, word };
}

/**
 * The word the spine acts on in a document's first line; undefined when the line is not what
 * `expect` requires. Agents set a verdict in bold or leave a space behind it; the words must
 * still be exact.
 */
export function firstWord(text: string, expect: FirstLine): string | undefined {
  const line = (text.split('\n', 1)[0] ?? '').replace(/\r$/, '');
  if (!KEYED.has(expect)) return FIRST_LINE[expect].exec(line)?.[1];
  if (line.length > MAX_KEYED_LINE) return undefined;
  return FIRST_LINE[expect].exec(line.replace(/^[*_`\s]+|[*_`\s]+$/g, ''))?.[1];
}
