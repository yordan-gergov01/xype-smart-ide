import { describe, expect, it } from 'vitest';

import { githubRepo } from '#spine/github-repo.ts';

describe('githubRepo', () => {
  it.each([
    ['https://github.com/sample/repo.git', 'sample/repo'],
    ['https://github.com/sample/repo', 'sample/repo'],
    ['git@github.com:sample/my.repo.git', 'sample/my.repo'],
    ['ssh://git@github.com/sample/repo.git\n', 'sample/repo'],
  ])('reads %s', (remote, repo) => {
    expect(githubRepo(remote)).toBe(repo);
  });

  it.each([
    'https://gitlab.com/sample/repo.git',
    'https://github.com.example.invalid/sample/repo',
    'https://github.com/sample/..',
    'https://github.com/sample/repo/extra',
    '/srv/repo.git',
  ])('refuses %s', (remote) => {
    expect(githubRepo(remote)).toBeUndefined();
  });
});
