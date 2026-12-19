import { delimiter, isAbsolute, join } from 'node:path';

import { isRegularFile } from '#spine/fs-paths.ts';

export type Env = Readonly<Record<string, string | undefined>>;

/** A case-insensitive lookup: Windows names the variable `Path`. */
export function envValue(env: Env, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

/** The `PATH` folders, in order. */
export function pathDirs(env: Env): string[] {
  return (envValue(env, 'PATH') ?? '').split(delimiter);
}

/**
 * The first `<dir>/<file>` that is a regular file, over absolute folders only: a relative
 * entry (`.`, `bin`) would let the working folder, such as a worktree, supply the program.
 */
export function findProgram(
  file: string,
  dirs: readonly string[],
  isFile: (path: string) => boolean = isRegularFile,
): string | undefined {
  return dirs
    .filter((dir) => dir !== '' && isAbsolute(dir))
    .map((dir) => join(dir, file))
    .find((path) => isFile(path));
}
