import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { lstatIfAny, renameOver } from '#spine/fs-paths.ts';

let dir: string;
let from: string;
let to: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xype-paths-'));
  [from, to] = [join(dir, 'a.tmp'), join(dir, 'a')];
  await writeFile(from, 'new');
  await writeFile(to, 'old');
});

afterEach(() => rm(dir, { recursive: true, force: true }));

/** Refuses the first `times` renames as Windows does while another program holds the file. */
function refusing(times: number, code = 'EPERM'): typeof rename {
  let calls = 0;
  return async (a, b) => {
    calls += 1;
    if (calls <= times) throw Object.assign(new Error('held'), { code });
    await rename(a, b);
  };
}

it('finds nothing at a missing path, nor below a file', async () => {
  expect(await lstatIfAny(join(dir, 'none'))).toBeUndefined();
  expect(await lstatIfAny(join(to, 'below'))).toBeUndefined();
  expect((await lstatIfAny(to))?.isFile()).toBe(true);
});

describe('renameOver', () => {
  it.each(['EPERM', 'EBUSY', 'EACCES'])('tries again after %s', async (code) => {
    await renameOver(from, to, { move: refusing(3, code), delayMs: 1 });
    expect(await readFile(to, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['a']);
  });

  it.each([
    ['a file that stays held', refusing(99)],
    ['any other error at once', refusing(1, 'ENOSPC')],
  ])('gives up on %s, keeps the old file and leaves no temporary one', async (_, move) => {
    await expect(renameOver(from, to, { move, delayMs: 1 })).rejects.toThrow('held');
    expect(await readFile(to, 'utf8')).toBe('old');
    expect(await readdir(dir)).toEqual(['a']);
  });
});
