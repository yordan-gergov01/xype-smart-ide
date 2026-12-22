import { describe, expect, it } from 'vitest';

import { changedNames } from '#spine/integrity.ts';

describe('changedNames', () => {
  const before = new Map([
    ['git/config', 'a'],
    ['ref/refs/heads/master', '1'],
    ['jobs/issue-1/spec.md', 's'],
    ['jobs/issue-1/runs.jsonl', 'r'],
  ]);

  it('names added, removed and changed entries, sorted', () => {
    const after = new Map([
      ['git/config', 'b'],
      ['jobs/issue-1/spec.md', 's'],
      ['git/hooks/pre-push', 'h'],
      ['jobs/issue-1/runs.jsonl', 'r'],
    ]);
    expect(changedNames(before, after, 'issue-1', new Map())).toEqual([
      'git/config',
      'git/hooks/pre-push',
      'ref/refs/heads/master',
    ]);
  });

  it('ignores only the files the spine wrote for this job, and its run log', () => {
    const after = new Map([
      ...before,
      ['jobs/issue-1/spec.md', 'new'],
      ['jobs/issue-1/runs.jsonl', 'more'],
    ]);
    expect(changedNames(before, after, 'issue-1', new Map([['spec.md', 'new']]))).toEqual([]);
    // Someone wrote over what the spine wrote, or put the old text back.
    const other = new Map([['spec.md', 'spine']]);
    expect(changedNames(before, after, 'issue-1', other)).toEqual(['jobs/issue-1/spec.md']);
    expect(changedNames(before, before, 'issue-1', other)).toEqual(['jobs/issue-1/spec.md']);
    expect(changedNames(before, after, 'issue-1', new Map())).toEqual(['jobs/issue-1/spec.md']);
    expect(changedNames(before, after, 'issue-2', new Map())).toEqual([
      'jobs/issue-1/runs.jsonl',
      'jobs/issue-1/spec.md',
    ]);
  });
});
