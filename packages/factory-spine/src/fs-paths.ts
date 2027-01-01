import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { lstat, open, readFile, rename, rm } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { PROGRAMS } from 'xype-config';

export function codeOf(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

/**
 * `lstat` that returns undefined for a missing path; links are reported, never followed.
 * Below a file nothing exists either: Linux says so with a code of its own.
 */
export async function lstatIfAny(path: string): Promise<Stats | undefined> {
  return lstat(path).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') return undefined;
    throw error;
  });
}

/** The file's text; undefined when it was removed since the caller looked. */
export async function readIfAny(path: string): Promise<string | undefined> {
  return readFile(path, 'utf8').catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  });
}

/** Windows keeps a file that a scanner reads; Node repeats only a recursive removal. */
export const REMOVE_ALL = {
  recursive: true,
  force: true,
  maxRetries: PROGRAMS.removeTries,
  retryDelay: PROGRAMS.removeWaitMs,
} as const;

export type Rename = (from: string, to: string) => Promise<void>;

/** Windows refuses a rename over a file that a scanner, an editor or the panel holds open. */
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** True for the errors Windows gives while another program holds or deletes a file. */
export function isHeld(error: unknown): boolean {
  return RETRYABLE.has(codeOf(error) ?? '');
}

/**
 * Renames the temporary file `from` over `to`, again after a moment while Windows says the
 * file is held; when it cannot, removes `from` and throws.
 */
export async function renameOver(
  from: string,
  to: string,
  { move = rename, delayMs = 50 }: { readonly move?: Rename; readonly delayMs?: number } = {},
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await move(from, to);
      return;
    } catch (error) {
      if (attempt >= PROGRAMS.renameTries || !isHeld(error)) {
        await rm(from, { force: true });
        throw error;
      }
      await sleep(delayMs * attempt);
    }
  }
}

/** Creates `path` exclusively (never through an existing file or link) and writes `text`. */
export async function writeNew(path: string, text: string, mode = 0o666): Promise<void> {
  const handle = await open(path, 'wx', mode);
  try {
    await handle.writeFile(text, 'utf8');
  } catch (error) {
    await handle.close();
    await rm(path, { force: true });
    throw error;
  }
  await handle.close();
}

/** Writes a file whole or not at all: a reader sees the old text or the new one. */
export async function replaceFile(path: string, text: string): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`;
  await writeNew(temp, text);
  await renameOver(temp, path);
}

/** True for an existing regular file (links followed): for finding installed programs. */
export function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
