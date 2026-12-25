import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FsJobStore, JobFolder, Spine, systemClock } from 'factory-spine';

import { isDrivePath, unfinishedJobs } from './project-jobs.ts';
import { rememberProject, trustedProjects, type ProjectMemory } from './trusted-projects.ts';

const NONE = { jobs: [], more: 0 };
let root: string;
let spine: Spine;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xype-jobs-'));
  spine = new Spine(new FsJobStore(root), systemClock);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('the unfinished jobs of a project', () => {
  const issue = (title: string): string => `<<<ISSUE-TEXT ${'a'.repeat(16)}>>>\nTitle: ${title}\n`;

  it('come with those that need a person first', async () => {
    const folder = new JobFolder(root);
    for (const number of [5, 6, 7]) await spine.create(number);
    await folder.write('issue-5', 'issue.md', issue('Say\u202Ehi'));
    await folder.write('issue-6', 'integrity-hold.txt', 'git/hooks\n');
    await spine.decide('issue-7', { type: 'cancel' });
    expect(await unfinishedJobs(root, [root])).toEqual({
      jobs: [
        { id: 'issue-6', title: '', group: 'Needs you', state: 'intake: held' },
        { id: 'issue-5', title: 'Say<U+202E>hi', group: 'Ready to run', state: 'intake' },
      ],
      more: 0,
    });
  });

  it('are at most ten, with short titles, and the rest is counted', async () => {
    for (let number = 1; number <= 12; number += 1) await spine.create(number);
    await new JobFolder(root).write('issue-1', 'issue.md', issue('x'.repeat(5000)));
    const found = await unfinishedJobs(root, [root]);
    expect(found).toMatchObject({ more: 2 });
    const jobs = 'jobs' in found ? found.jobs : [];
    expect(jobs).toHaveLength(10);
    expect(jobs.find(({ id }) => id === 'issue-1')?.title).toHaveLength(200);
  });

  it('are not read in a project the person has not trusted', async () => {
    await spine.create(5);
    expect(await unfinishedJobs(root, [join(root, 'other')])).toEqual(NONE);
    expect(await unfinishedJobs(undefined, [root])).toEqual(NONE);
  });

  it('are none without the factory, and the project stays as it was', async () => {
    expect(await unfinishedJobs(root, [root])).toEqual(NONE);
    const gone = join(root, 'gone');
    expect(await unfinishedJobs(gone, [gone])).toEqual(NONE);
    expect(await readdir(root)).toEqual([]);
  });

  it('are said to be broken when they cannot be read', async () => {
    await spine.create(5);
    await writeFile(join(root, '.factory', 'jobs', 'issue-5', 'job.json'), '{}');
    expect(await unfinishedJobs(root, [root])).toEqual({ broken: true });
  });
});

it.each([
  ['c:\\work\\shop', 'win32', true],
  ['D:/work', 'win32', true],
  ['\\\\server\\share', 'win32', false],
  ['\\\\?\\UNC\\server\\share', 'win32', false],
  ['//server/share', 'win32', false],
  ['relative', 'win32', false],
  ['/home/dev', 'linux', true],
  ['//server/share', 'linux', false],
] as const)('%s on %s is on a drive: %s', (path, platform, expected) => {
  expect(isDrivePath(path, platform)).toBe(expected);
});

it('trusted projects are remembered once, the latest first, and not without end', async () => {
  let kept: unknown = 'not a list';
  const memory: ProjectMemory = {
    get: () => kept,
    update: (_, value) => {
      kept = value;
      return Promise.resolve();
    },
  };
  expect(trustedProjects(memory)).toEqual([]);
  for (let at = 0; at < 60; at += 1) await rememberProject(memory, `c:\\p${String(at)}`);
  await rememberProject(memory, 'c:\\p30');
  expect(trustedProjects(memory)).toHaveLength(50);
  expect(trustedProjects(memory).slice(0, 2)).toEqual(['c:\\p30', 'c:\\p59']);
});
