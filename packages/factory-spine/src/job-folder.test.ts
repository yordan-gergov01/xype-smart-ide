import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { InvalidJobIdError, JobLockedError, UnsafePathError } from '#spine/errors.ts';
import { JobFolder } from '#spine/job-folder.ts';

let root: string;
let folder: JobFolder;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xype-folder-'));
  folder = new JobFolder(root);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('JobFolder', () => {
  it('writes, replaces, appends and reads job files in sub-folders', async () => {
    const path = await folder.write('issue-1', 'round-1/review-code.md', 'one');
    expect(path).toBe(join(root, '.factory', 'jobs', 'issue-1', 'round-1', 'review-code.md'));
    await folder.write('issue-1', 'round-1/review-code.md', 'two');
    expect(await folder.read('issue-1', 'round-1/review-code.md')).toBe('two');
    await folder.append('issue-1', 'runs.jsonl', '{"a":1}');
    await folder.append('issue-1', 'runs.jsonl', '{"a":2}');
    expect(await folder.read('issue-1', 'runs.jsonl')).toBe('{"a":1}\n{"a":2}\n');
    expect(await folder.read('issue-1', 'missing.md')).toBeUndefined();
    expect(await folder.read('issue-2', 'missing.md')).toBeUndefined();
  });

  it('refuses names that climb out, absolute names and bad ids', () => {
    for (const name of ['../x', 'a/../b', '/etc/x', 'C:/x', 'A.md', '']) {
      expect(() => folder.path('issue-1', name)).toThrow(UnsafePathError);
    }
    expect(() => folder.path('../issue-1', 'a.md')).toThrow(InvalidJobIdError);
  });

  it('refuses links on the way and at the file', async () => {
    await folder.write('issue-1', 'a.md', 'x');
    const outside = join(root, 'outside');
    await mkdir(outside);
    await symlink(outside, join(root, '.factory', 'jobs', 'issue-1', 'round-1'), 'junction');
    await expect(folder.write('issue-1', 'round-1/b.md', 'x')).rejects.toBeInstanceOf(
      UnsafePathError,
    );
    await mkdir(join(root, '.factory', 'jobs', 'issue-1', 'dir.md'));
    await expect(folder.read('issue-1', 'dir.md')).rejects.toBeInstanceOf(UnsafePathError);
    await writeFile(join(outside, 'c.md'), 'x');
    await expect(folder.read('issue-1', 'round-1/c.md')).rejects.toBeInstanceOf(UnsafePathError);
  });

  it('holds a lock so a second run is refused, and releases it after', async () => {
    await folder.locked('issue-1', 'run.lock', async () => {
      await expect(
        folder.locked('issue-1', 'run.lock', () => Promise.resolve(1)),
      ).rejects.toBeInstanceOf(JobLockedError);
    });
    await expect(folder.locked('issue-1', 'run.lock', () => Promise.resolve(2))).resolves.toBe(2);
  });
});
