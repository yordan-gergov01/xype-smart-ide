import { mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOX } from 'xype-config';

import {
  applyChanges,
  blobsIn,
  ChangeRefusedError,
  changesIn,
  checkChanges,
  type Change,
} from '#spine/box/changes.ts';
import { writeFiles } from '#spine/testing/git-repo.ts';

const ID = 'a'.repeat(40);
const NONE = '0'.repeat(40);
const line = (mode: string, blob: string, word: string, path: string): string =>
  `:100644 ${mode} ${ID} ${blob} ${word}\0${path}\0`;
const put = (path: string, mode = '100644'): Change => ({ path, mode, blob: ID });
const gone = (path: string): Change => ({ path, mode: '000000', blob: undefined });
const fine = (): undefined => undefined;

describe('what the box says a command changed', () => {
  it('is read field by field', () => {
    const raw = line('100755', ID, 'M', 'src/a b.sh') + line('000000', NONE, 'D', 'old.ts');
    expect(changesIn(Buffer.from(raw))).toEqual([put('src/a b.sh', '100755'), gone('old.ts')]);
    expect(changesIn(Buffer.alloc(0))).toEqual([]);
  });

  it.each([
    ['another shape', Buffer.from('M\0a.ts\0')],
    ['a missing name', Buffer.from(`:100644 100644 ${ID} ${ID} M\0`)],
    [
      'a name that is no text',
      Buffer.concat([Buffer.from(line('100644', ID, 'M', 'a')), Buffer.from([0xff, 0])]),
    ],
  ])('is refused with %s', (_name, raw) => {
    expect(() => changesIn(raw)).toThrow(ChangeRefusedError);
  });

  it.each([
    '../x',
    '/x',
    'a//b',
    'C:/x',
    'a:stream',
    'a\\b',
    'nul',
    'src/CON.ts',
    'GIT~1/config',
    'a.',
    'a /b',
    'a\nb',
    'x'.repeat(501),
  ])('is refused with the name %j', (path) => {
    for (const change of [put(path), gone(path)]) {
      expect(() => {
        checkChanges([change], fine, []);
      }).toThrow(ChangeRefusedError);
    }
  });

  it('is refused with links, repositories, too many files and what the guard refuses', () => {
    const check =
      (changes: Change[], known: string[] = []) =>
      () => {
        checkChanges(changes, (path) => (path === 'no.ts' ? 'not for agents' : undefined), known);
      };
    expect(check([put('a', '120000')])).toThrow('a link');
    expect(check([put('a', '160000')])).toThrow('another repository');
    expect(check([put('no.ts')])).toThrow('not for agents');
    expect(check([gone('no.ts')])).toThrow('not for agents');
    const many = Array.from({ length: BOX.maxFiles + 1 }, (_, i) => put(`f${String(i)}`));
    expect(check(many)).toThrow('more than');
    expect(check([put('A.ts')], ['a.ts'])).toThrow('upper and lower case');
    expect(check([put('A.ts'), put('a.ts')])).toThrow('upper and lower case');
    expect(check([put('A.ts'), gone('a.ts')], ['a.ts'])).not.toThrow();
  });

  it('gives each file its content, and refuses an answer that is cut or mixed up', () => {
    const [one, two] = ['1'.repeat(40), '2'.repeat(40)];
    const batch = Buffer.from(`${one} blob 3\na\nb\n${two} blob 0\n\n`);
    const blobs = blobsIn(batch, [one, two]);
    expect([blobs.get(one)?.toString(), blobs.get(two)?.length]).toEqual(['a\nb', 0]);
    for (const [bad, ids] of [
      [batch, [two, one]],
      [batch.subarray(0, 46), [one]],
      [Buffer.from(`${one} missing\n`), [one]],
      [Buffer.alloc(0), [one]],
    ] as const) {
      expect(() => blobsIn(bad, ids)).toThrow(ChangeRefusedError);
    }
  });
});

describe('taking changes into the worktree', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'xype-changes-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const blobs = new Map([[ID, Buffer.from('new\n')]]);

  it('writes, removes, and puts a file where a folder was', async () => {
    await writeFiles(dir, { 'a.ts': 'old\n', 'was/deep/b.ts': 'x\n', 'keep/c.ts': 'x\n' });
    await applyChanges(dir, [put('a.ts'), put('was'), gone('was/deep/b.ts')], blobs);
    expect(await readFile(join(dir, 'a.ts'), 'utf8')).toBe('new\n');
    expect(await readFile(join(dir, 'was'), 'utf8')).toBe('new\n');
    expect((await readdir(dir)).sort()).toEqual(['a.ts', 'keep', 'was']);
  });

  it('writes nothing when something that stays is in the way', async () => {
    await writeFiles(dir, { 'a.ts': 'old\n', 'full/kept.ts': 'x\n', file: 'x\n' });
    for (const path of ['full', 'file/below.ts']) {
      await expect(applyChanges(dir, [put('a.ts'), put(path)], blobs)).rejects.toThrow(
        'in the place',
      );
    }
    expect(await readFile(join(dir, 'a.ts'), 'utf8')).toBe('old\n');
  });

  it('never writes through a linked folder', async () => {
    const other = await mkdtemp(join(tmpdir(), 'xype-other-'));
    await symlink(other, join(dir, 'link'), 'junction');
    await expect(applyChanges(dir, [put('link/a.ts')], blobs)).rejects.toThrow('a link');
    expect(await readdir(other)).toEqual([]);
    await rm(other, { recursive: true });
  });
});
