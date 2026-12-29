// The Node.js that runs the factory's command line. Not the IDE's own executable: the
// stage guard and the step's process group start it again, and it would open a window.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { PROGRAMS } from 'xype-config';

import { findProgram, pathDirs, withoutHub, type Env } from 'factory-spine';

const NEEDS = [24, 2] as const;

export const NO_NODE =
  'The factory needs Node.js 24.2 or newer. Install it from nodejs.org and restart the IDE.';

export function isNewEnough(version: string): boolean {
  const [major = 0, minor = 0] = (/^v(\d+)\.(\d+)\./.exec(version.trim()) ?? [])
    .slice(1)
    .map(Number);
  return major > NEEDS[0] || (major === NEEDS[0] && minor >= NEEDS[1]);
}

function versionOf(file: string): Promise<string> {
  return new Promise((done) => {
    // The one on PATH may be a version manager's script, which needs the rest.
    const env = { ...withoutHub(process.env) };
    execFile(
      file,
      ['--version'],
      { timeout: PROGRAMS.helloTimeoutMs, windowsHide: true, env },
      (error, stdout) => {
        done(error === null ? stdout : '');
      },
    );
  });
}

/** The one the installed IDE brings in `<dist>/node`, then the first on `PATH`. */
export async function findNode(
  dist: string,
  env: Env,
  platform: NodeJS.Platform,
): Promise<string | undefined> {
  const name = platform === 'win32' ? 'node.exe' : 'node';
  const own = join(dist, 'node', name);
  const file = existsSync(own) ? own : findProgram(name, pathDirs(env));
  return file !== undefined && isNewEnough(await versionOf(file)) ? file : undefined;
}
