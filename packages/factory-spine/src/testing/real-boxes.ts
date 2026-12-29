import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll } from 'vitest';

import type { BoxOrder } from '#spine/box/box.ts';
import { DockerBoxes } from '#spine/box/docker-boxes.ts';
import { enginesOf, findDocker } from '#spine/box/docker.ts';

/** Real boxes for the tests with Docker, with the settings folder removed after the file. */
export function realBoxes(): DockerBoxes {
  const config = mkdtempSync(join(tmpdir(), 'xype-docker-'));
  afterAll(() => {
    rmSync(config, { recursive: true, force: true });
  });
  return new DockerBoxes({ env: process.env, home: homedir(), platform: process.platform, config });
}

/** What `docker` itself says, past the code under test. */
export function docker(...args: string[]): string {
  const file = findDocker(process.env, process.platform) ?? 'docker';
  for (const engine of enginesOf(homedir(), process.platform)) {
    const { status, stdout } = spawnSync(file, ['-H', engine, ...args], { encoding: 'utf8' });
    if (status === 0) return stdout.trim();
  }
  throw new Error('docker did not answer');
}

export const boxOrder = (
  repository: string,
  commit: string,
  label: string,
  more: Partial<BoxOrder> = {},
): BoxOrder => ({
  label,
  repository,
  base: commit,
  head: commit,
  dockerfile: 'FROM node:24.24.0-bookworm\n',
  install: 'true\n',
  settings: { commands: new Map(), hosts: [] },
  ...more,
});
