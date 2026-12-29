import { join } from 'node:path';

import { envValue, findProgram, pathDirs } from '#spine/find-program.ts';

/** A `sh` of this machine, to check the scripts setup writes; Git for Windows brings one. */
export function localShell(): string | undefined {
  if (process.platform !== 'win32') return '/bin/sh';
  const programs = envValue(process.env, 'PROGRAMFILES');
  const git = programs === undefined ? [] : [join(programs, 'Git', 'bin')];
  return findProgram('sh.exe', [...pathDirs(process.env), ...git]);
}
