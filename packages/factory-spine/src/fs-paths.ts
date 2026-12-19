import { statSync } from 'node:fs';
import { lstat, open, rm } from 'node:fs/promises';
import type { Stats } from 'node:fs';

export function codeOf(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

/** `lstat` that returns undefined for a missing path; links are reported, never followed. */
export async function lstatIfAny(path: string): Promise<Stats | undefined> {
  return lstat(path).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  });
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

/** True for an existing regular file (links followed): for finding installed programs. */
export function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
