// Shared by the fork's command-line scripts.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORK = fileURLToPath(new URL('..', import.meta.url));
export const REPO = path.resolve(FORK, '..');

/** @param {string} line */
export function log(line) {
  process.stdout.write(`${line}\n`);
}

/** @param {string} file */
export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/**
 * Runs a command without a shell and stops on a failure.
 *
 * @param {string} command
 * @param {readonly string[]} args
 * @param {string} [cwd]
 */
export function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args[0] ?? ''} ended with ${String(result.status)}`);
  }
}
