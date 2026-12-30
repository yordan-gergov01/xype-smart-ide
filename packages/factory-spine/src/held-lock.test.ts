import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { lockState, removeAbandoned, withLock } from '#spine/held-lock.ts';
import { removeTestDir } from '#spine/testing/git-repo.ts';

let dir: string;
let lock: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xype-lock-'));
  lock = join(dir, 'run.lock');
});

afterEach(() => removeTestDir(dir));

const taken = (): Promise<Error> => Promise.resolve(new Error('taken'));
/** The id of a program that has just ended. */
const gone = (): number => spawnSync(process.execPath, ['-e', '']).pid;

describe('a lock', () => {
  it('is held while the work runs, and nobody else gets it', async () => {
    await withLock(lock, taken, async () => {
      expect(await lockState(lock)).toMatchObject({ kind: 'held', holder: { pid: process.pid } });
      await expect(withLock(lock, taken, () => Promise.resolve())).rejects.toThrow('taken');
    });
    expect(await lockState(lock)).toEqual({ kind: 'free' });
  });

  it('is given back when the work fails, and never another program’s', async () => {
    const fails = withLock(lock, taken, () => Promise.reject(new Error('work')));
    await expect(fails).rejects.toThrow('work');
    expect(await readdir(dir)).toEqual([]);
    await withLock(lock, taken, () => writeFile(lock, 'somebody else\n'));
    expect(await readFile(lock, 'utf8')).toBe('somebody else\n');
  });

  it('is abandoned once its program is gone or the computer was started again', async () => {
    await withLock(lock, taken, async () => {
      const [pid = '', since = '', word = '', system = ''] = (await readFile(lock, 'utf8')).split(
        ' ',
      );
      const kindOf = async (text: string): Promise<string> => {
        await writeFile(lock, text);
        return (await lockState(lock)).kind;
      };
      expect(await kindOf(`${String(gone())} ${since} ${word} ${system} 1\n`)).toBe('abandoned');
      // The forms before.
      expect(await kindOf(`${String(gone())} ${since} x\n`)).toBe('abandoned');
      expect(await kindOf(`${String(gone())}\n`)).toBe('abandoned');
      expect(await kindOf(`${pid} ${since} ${word} ${system} 999999999\n`)).toBe('abandoned');
      // A clock that was set forward proves nothing about a program that runs.
      expect(await kindOf(`${pid} 1000 ${word} ${system} 1\n`)).toBe('held');
    });
  });

  it('is never judged from another system, whose processes cannot be seen', async () => {
    await writeFile(lock, `${String(gone())} ${String(Date.now())} x 0123456789ab 999999999\n`);
    expect(await lockState(lock)).toMatchObject({ kind: 'held', holder: { elsewhere: true } });
  });

  it('counts as held while it is written, and as abandoned when that was cut off', async () => {
    await writeFile(lock, '');
    expect((await lockState(lock)).kind).toBe('held');
    await utimes(lock, 1, 1);
    expect((await lockState(lock)).kind).toBe('abandoned');
  });

  it('is judged by its process when its time makes no sense', async () => {
    await writeFile(lock, `${String(process.pid)} 9999999999999999 x\n`);
    expect(await lockState(lock)).toMatchObject({ kind: 'held', holder: undefined });
  });

  it('is removed past the guard of a program that is gone, never past one that works', async () => {
    const guard = `${lock}.guard`;
    await writeFile(lock, 'old\n');
    await withLock(guard, taken, async () => {
      // However long that program was held up.
      await utimes(guard, 1, 1);
      expect(await removeAbandoned(lock, 'old\n')).toBe(false);
    });
    await writeFile(guard, `${String(gone())} 1000 x\n`);
    expect(await removeAbandoned(lock, 'old\n')).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it('is removed only as it was judged', async () => {
    await writeFile(lock, 'new\n');
    expect(await removeAbandoned(lock, 'old\n')).toBe(false);
    expect(await readFile(lock, 'utf8')).toBe('new\n');
    const both = await Promise.all([
      removeAbandoned(lock, 'new\n'),
      removeAbandoned(lock, 'new\n'),
    ]);
    expect(both.sort()).toEqual([false, true]);
    expect(await readdir(dir)).toEqual([]);
  });
});
