import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { DOCUMENTS } from 'xype-config';

import { JobFileInvalidError, JobLockedError, UnsafePathError } from '#spine/errors.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import type { Rename } from '#spine/fs-paths.ts';
import { newJob } from '#spine/job.ts';
import { jobStoreContract } from '#spine/testing/job-store-contract.ts';
import { MemoryJobStore } from '#spine/testing/memory-job-store.ts';

const T0 = new Date('2026-12-16T10:00:00Z');
const roots: string[] = [];
const jobDir = (root: string): string => join(root, '.factory', 'jobs', 'issue-1');

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'xype-spine-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});

jobStoreContract('MemoryJobStore', () => Promise.resolve(new MemoryJobStore()));
jobStoreContract('FsJobStore', async () => new FsJobStore(await tempRoot()));

describe('FsJobStore files', () => {
  it('writes readable JSON and leaves no temporary or lock file', async () => {
    const root = await tempRoot();
    await new FsJobStore(root).create(newJob(1, T0));
    expect(await readdir(jobDir(root))).toEqual(['job.json']);
    const text = await readFile(join(jobDir(root), 'job.json'), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ id: 'issue-1', stage: 'intake' });
  });

  it('refuses a broken job file', async () => {
    const root = await tempRoot();
    const store = new FsJobStore(root);
    await store.create(newJob(1, T0));
    const path = join(jobDir(root), 'job.json');
    await writeFile(path, '{"schemaVersion": 1, "id": "issue-1"}');
    await expect(store.get('issue-1')).rejects.toThrow(JobFileInvalidError);
    await writeFile(path, 'not json');
    await expect(store.get('issue-1')).rejects.toThrow(/not JSON/);
  });

  it('refuses to write while another process holds the lock', async () => {
    const root = await tempRoot();
    const store = new FsJobStore(root);
    await store.create(newJob(1, T0));
    await writeFile(join(jobDir(root), 'job.lock'), `${String(process.pid)}\n`);
    await expect(store.update('issue-1', (j) => j)).rejects.toThrow(JobLockedError);
    // Left by a program that is gone.
    await writeFile(
      join(jobDir(root), 'job.lock'),
      `${String(spawnSync(process.execPath, ['-e', '']).pid)} 1000 x\n`,
    );
    expect((await store.update('issue-1', (j) => j)).id).toBe('issue-1');
  });

  it('retries a rename the operating system refuses for a moment', async () => {
    let failures = 2;
    const flaky: Rename = async (from, to) => {
      if (failures > 0) {
        failures -= 1;
        throw Object.assign(new Error('busy'), { code: 'EPERM' });
      }
      const { rename } = await import('node:fs/promises');
      await rename(from, to);
    };
    const root = await tempRoot();
    const store = new FsJobStore(root, { rename: flaky, retryDelayMs: 1 });
    await store.create(newJob(1, T0));
    expect((await store.get('issue-1')).id).toBe('issue-1');
  });

  it('gives up on a rename that keeps failing, and releases the lock', async () => {
    const stuck: Rename = () => Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    const root = await tempRoot();
    const store = new FsJobStore(root, { rename: stuck, retryDelayMs: 1 });
    await expect(store.create(newJob(1, T0))).rejects.toThrow('busy');
    expect(await readdir(jobDir(root))).not.toContain('job.lock');
  });

  it('refuses a job file that holds another job', async () => {
    const root = await tempRoot();
    const store = new FsJobStore(root);
    await store.create(newJob(1, T0));
    await store.create(newJob(2, T0));
    const two = await readFile(join(root, '.factory', 'jobs', 'issue-2', 'job.json'), 'utf8');
    await writeFile(join(jobDir(root), 'job.json'), two);
    await expect(store.get('issue-1')).rejects.toThrow(/holds issue-2, not issue-1/);
  });

  it('refuses a job file that is too large to be metadata', async () => {
    const root = await tempRoot();
    const store = new FsJobStore(root);
    await store.create(newJob(1, T0));
    await writeFile(join(jobDir(root), 'job.json'), ' '.repeat(DOCUMENTS.maxJobFile + 1));
    await expect(store.get('issue-1')).rejects.toThrow(/too large/);
  });
});

describe('FsJobStore links', () => {
  // A junction needs no extra rights on Windows; elsewhere it is a plain directory link.
  it('never follows a linked .factory folder out of the project', async () => {
    const root = await tempRoot();
    const elsewhere = await tempRoot();
    await symlink(elsewhere, join(root, '.factory'), 'junction');
    await expect(new FsJobStore(root).create(newJob(1, T0))).rejects.toThrow(UnsafePathError);
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('never reads through a linked job folder', async () => {
    const root = await tempRoot();
    const store = new FsJobStore(root);
    await store.create(newJob(1, T0));
    const other = await tempRoot();
    await mkdir(join(other, 'issue-1'));
    await rm(jobDir(root), { recursive: true });
    await symlink(join(other, 'issue-1'), jobDir(root), 'junction');
    await expect(store.get('issue-1')).rejects.toThrow(UnsafePathError);
  });
});
