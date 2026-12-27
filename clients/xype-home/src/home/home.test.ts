import { expect, test } from 'vitest';

import { ACTIONS, parseRequest } from './actions.ts';
import { homePage } from './page.ts';
import { recentProjects } from './recent.ts';

const file = (path: string) => ({ scheme: 'file', authority: '', path });
const page = (projects: ReturnType<typeof recentProjects>) =>
  homePage({ nonce: 'n0nce', cspSource: 'csp:', markUri: 'csp:/mark.png', projects });

test('recent folders and workspaces are listed; unknown entries are left out', () => {
  const projects = recentProjects({
    workspaces: [
      { folderUri: file('/c:/work/shop') },
      { workspace: { id: '1', configPath: file('/c:/work/all.code-workspace') } },
      { folderUri: { scheme: 'vscode-remote', authority: 'wsl+ubuntu', path: '/home/dev/api' } },
      { folderUri: 'c:/not/a/uri' },
      null,
    ],
    files: [],
  });
  expect(projects.map(({ kind, name, location }) => [kind, name, location])).toEqual([
    ['folder', 'shop', 'c:/work'],
    ['workspace', 'all', 'c:/work'],
    ['folder', 'api', 'wsl+ubuntu home/dev'],
  ]);
});

test('an answer of another shape gives no projects', () => {
  for (const answer of [undefined, null, 'x', {}, { workspaces: 'x' }]) {
    expect(recentProjects(answer)).toEqual([]);
  }
  expect(page([])).toContain('Projects you open appear here.');
});

test('a folder name cannot inject markup', () => {
  const html = page(recentProjects({ workspaces: [{ folderUri: file('/<img src=x>') }] }));
  expect(html).not.toContain('<img src=x>');
  expect(html).toContain('&#60;img src=x&#62;');
});

test('the page allows only its own style, script and image', () => {
  expect(page([])).toContain('default-src &#39;none&#39;; img-src csp:;');
  expect(page([])).not.toMatch(/https?:/);
});

test('the page can ask only for a known action, a position or a job', () => {
  expect(parseRequest({ action: 'open' })).toEqual({ kind: 'action', action: ACTIONS[0] });
  expect(parseRequest({ project: 2 })).toEqual({ kind: 'project', index: 2 });
  expect(parseRequest({ job: '0/issue-1' })).toEqual({ kind: 'job', ref: '0/issue-1' });
  expect(parseRequest({ ask: 'jobs' })).toEqual({ kind: 'jobs' });
  expect(parseRequest({ ask: 'sign-in' })).toEqual({ kind: 'sign-in' });
  expect(parseRequest({ ask: 'claude' })).toEqual({ kind: 'claude' });
  for (const message of [
    { action: 'workbench.action.quit' },
    { project: 'x' },
    { job: 1 },
    { ask: 'x' },
    null,
    'open',
  ]) {
    expect(parseRequest(message)).toBeUndefined();
  }
});
