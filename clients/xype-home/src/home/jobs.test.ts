import { expect, test } from 'vitest';

import { JobReader } from './job-reader.ts';
import { homeJobs, jobsHtml, mayRead, NO_JOBS } from './jobs.ts';
import type { RecentProject } from './recent.ts';

const project = (name: string, uri: Partial<RecentProject['uri']> = {}): RecentProject => ({
  kind: 'folder',
  uri: { scheme: 'file', authority: '', path: `/c:/work/${name}`, ...uri },
  name,
  location: 'c:/work',
});
const job = (id: string, group: string, title = '') => ({ id, title, group, state: 'intake' });

test('jobs of all projects are listed by who has to act', () => {
  const found = homeJobs(
    [project('shop'), project('api')],
    [
      { jobs: [job('issue-1', 'Ready to run'), job('issue-2', 'Running')] },
      { jobs: [job('issue-1', 'Needs you')] },
    ],
  );
  expect(found.jobs.map(({ ref, project, group }) => [ref, project.name, group])).toEqual([
    ['1/issue-1', 'api', 'Needs you'],
    ['0/issue-2', 'shop', 'Running'],
    ['0/issue-1', 'shop', 'Ready to run'],
  ]);
});

test('an answer of another shape gives no jobs', () => {
  const answers = [
    undefined,
    null,
    'x',
    { jobs: 'x' },
    { jobs: [null, {}, job('issue-1', 'Finished'), { ...job('issue-1', 'Running'), title: 5 }] },
  ];
  const projects = answers.map((_, at) => project(String(at)));
  expect(homeJobs(projects, answers)).toEqual(NO_JOBS);
  expect(jobsHtml(NO_JOBS)).toBe('');
});

test('a title from an issue cannot inject markup, and one without a title shows its id', () => {
  const html = jobsHtml(
    homeJobs(
      [project('<b>shop')],
      [{ jobs: [job('issue-1', 'Running', '<img src=x>'), job('issue-2"', 'Running')] }],
    ),
  );
  expect(html).not.toMatch(/<img|<b>/);
  expect(html).toContain('&#60;img src=x&#62;');
  expect(html).toContain('<strong>issue-2&#34;</strong>');
  expect(html).toContain('data-job="0/issue-2&#34;"');
});

test('a project whose jobs cannot be read, or not all are listed, is named', () => {
  const answers = [{ broken: true }, { jobs: [], more: 3 }];
  const html = jobsHtml(homeJobs([project('shop'), project('<b>api')], answers));
  expect(html).toContain('<p>3 more in &#60;b&#62;api.</p>');
  expect(html).toContain('The jobs of shop cannot be read.');
});

test('only local folders are asked about', () => {
  expect(mayRead(project('shop'))).toBe(true);
  expect(mayRead(project('shop', { authority: 'server' }))).toBe(false);
  expect(mayRead(project('shop', { scheme: 'vscode-remote', authority: 'wsl+ubuntu' }))).toBe(
    false,
  );
  expect(mayRead({ ...project('all'), kind: 'workspace' })).toBe(false);
});

test('a slow project holds back neither the others nor a second question', async () => {
  let wake: (answer: unknown) => void = () => {};
  const reads: string[] = [];
  const read = ({ name }: RecentProject): Promise<unknown> => {
    reads.push(name);
    if (name === 'gone') return Promise.reject(new Error('no such command'));
    if (name === 'fast') return Promise.resolve({ jobs: [job('issue-1', 'Running')] });
    return new Promise((done) => (wake = done));
  };
  const reader = new JobReader([project('slow'), project('fast'), project('gone')], read, 5);
  const ids = async (): Promise<string[]> => (await reader.refresh()).jobs.map(({ ref }) => ref);
  expect(await ids()).toEqual(['1/issue-1']);
  expect(await ids()).toEqual(['1/issue-1']);
  expect(reads.filter((name) => name === 'slow')).toHaveLength(1);
  wake({ jobs: [job('issue-2', 'Needs you')] });
  await Promise.resolve();
  expect(await ids()).toEqual(['0/issue-2', '1/issue-1']);
});
