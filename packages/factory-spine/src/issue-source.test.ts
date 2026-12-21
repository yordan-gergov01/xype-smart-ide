import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { IssueSourceError } from '#spine/errors.ts';
import { GhIssueSource } from '#spine/gh-issue-source.ts';
import type { IssueRecord } from '#spine/issues.ts';
import {
  CONTRACT_ISSUES,
  CONTRACT_WRITERS,
  issueSourceContract,
} from '#spine/testing/issue-source-contract.ts';
import { MemoryIssueSource, sampleIssue } from '#spine/testing/memory-issue-source.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-gh.mjs', import.meta.url));
const REPO = 'sample/repo';

/** The JSON `gh issue view` prints for a record. */
function ghShape(issue: IssueRecord): Record<string, unknown> {
  return {
    number: issue.number,
    title: issue.title,
    body: issue.body,
    url: issue.url,
    state: issue.open ? 'OPEN' : 'CLOSED',
    labels: issue.labels.map((name) => ({ id: `L_${name}`, name, color: 'ededed' })),
    author: { login: issue.author, name: 'Sample', is_bot: false },
  };
}

/** A `GhIssueSource` over `node fake-gh.mjs`; returns it and the call log's path. */
function fakeGh(
  broken: boolean,
  env: Record<string, string> = {},
  extra: readonly IssueRecord[] = [],
  repo = REPO,
): { source: GhIssueSource; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'xype-fake-gh-'));
  const data = join(dir, 'data.json');
  const log = join(dir, 'calls.jsonl');
  const issues = [...CONTRACT_ISSUES, ...extra].map(ghShape);
  writeFileSync(data, JSON.stringify({ repo, issues, writers: CONTRACT_WRITERS, broken }));
  const source = new GhIssueSource({
    executable: { file: process.execPath, args: [FAKE] },
    repo,
    env: { PATH: process.env.PATH ?? '', ...env, FAKE_GH_DATA: data, FAKE_GH_LOG: log },
  });
  return { source, log };
}

const live = (): AbortSignal => new AbortController().signal;

issueSourceContract('GhIssueSource', (broken) => fakeGh(broken).source);
issueSourceContract(
  'MemoryIssueSource',
  (broken) => new MemoryIssueSource(CONTRACT_ISSUES, CONTRACT_WRITERS, broken),
);

describe('GhIssueSource', () => {
  it('names the repository and runs outside the project', async () => {
    const { source, log } = fakeGh(false, { GH_REPO: 'other/repo', GH_HOST: 'example.invalid' });
    await source.labelled('factory', live());
    await source.get(1, live());
    const calls = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { args: string[]; cwd: string });
    for (const call of calls) {
      expect(call.args).toContain(call.args[0] === 'api' ? '--hostname' : 'github.com/sample/repo');
      expect(call.cwd).not.toBe(process.cwd());
    }
  });

  it('refuses an answer for another repository or a pull request', async () => {
    const { source } = fakeGh(false, {}, [
      sampleIssue(5, { url: 'https://github.com/sample/repo/pull/5' }),
      sampleIssue(6, { url: 'https://github.com/other/repo/issues/6' }),
    ]);
    await expect(source.get(5, live())).rejects.toBeInstanceOf(IssueSourceError);
    await expect(source.get(6, live())).rejects.toBeInstanceOf(IssueSourceError);
  });

  it('matches the repository without regard to case', async () => {
    const { source } = fakeGh(false, {}, [], 'Sample/Repo');
    await expect(source.get(1, live())).resolves.toMatchObject({ number: 1 });
  });

  it('never asks about a bot or an unusual login', async () => {
    const { source, log } = fakeGh(false);
    await expect(source.canWrite('app/sample-bot', live())).resolves.toBe(false);
    await expect(source.canWrite('../x', live())).resolves.toBe(false);
    expect(() => readFileSync(log, 'utf8')).toThrow();
  });

  it('refuses a relative gh or a repository that is not owner/name', () => {
    const env = {};
    expect(
      () => new GhIssueSource({ executable: { file: 'gh', args: [] }, repo: REPO, env }),
    ).toThrow(IssueSourceError);
    expect(
      () =>
        new GhIssueSource({
          executable: { file: process.execPath, args: [] },
          repo: 'a/b/c',
          env,
        }),
    ).toThrow(IssueSourceError);
  });
});
