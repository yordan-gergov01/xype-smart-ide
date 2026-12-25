import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import { findNode, isNewEnough } from './node.ts';

it.each([
  ['v24.2.0\n', true],
  ['v25.0.1', true],
  ['v24.1.9', false],
  ['v22.20.0', false],
  ['', false],
])('takes %j: %s', (version, expected) => {
  expect(isNewEnough(version)).toBe(expected);
});

it('finds node on PATH, and nothing where there is none', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'xype-node-'));
  try {
    const env = { PATH: dirname(process.execPath) };
    expect(await findNode(dist, env, process.platform)).toBe(process.execPath);
    expect(await findNode(dist, { PATH: dist }, process.platform)).toBeUndefined();
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});
