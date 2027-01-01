import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { InboundSourceError } from '#spine/errors.ts';
import { GhIssueSource } from '#spine/gh-issue-source.ts';
import type { InboundReport } from '#spine/inbound.ts';
import {
  contractReports,
  CONTRACT_WRITERS,
  inboundSourceContract,
  type MakeSource,
} from '#spine/testing/inbound-source-contract.ts';
import { issueSourceContract } from '#spine/testing/issue-source-contract.ts';
import { MemoryIssueSource, sampleIssue } from '#spine/testing/memory-issue-source.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-gh.mjs', import.meta.url));
const REPO = 'sample/repo';
/** How GitHub names its issues, and how a tracker with a key per project does. */
const github = (n: number): string => String(n);
const keyed = (n: number): string => `ABC-${String(n)}`;

/** The JSON `gh issue view` prints for a record. */
function ghShape(issue: InboundReport): Record<string, unknown> {
  return {
    number: Number(issue.ref),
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
  extra: readonly InboundReport[] = [],
  repo = REPO,
): { source: GhIssueSource; log: string } {
  const dir = mkdtempSync(join(tmpdir(), 'xype-fake-gh-'));
  const data = join(dir, 'data.json');
  const log = join(dir, 'calls.jsonl');
  const issues = [...contractReports(github), ...extra].map(ghShape);
  writeFileSync(data, JSON.stringify({ repo, issues, writers: CONTRACT_WRITERS, broken }));
  const source = new GhIssueSource({
    executable: { file: process.execPath, args: [FAKE] },
    repo,
    env: { PATH: process.env.PATH ?? '', ...env, FAKE_GH_DATA: data, FAKE_GH_LOG: log },
  });
  return { source, log };
}

const live = (): AbortSignal => new AbortController().signal;

const memory = (ref: (n: number) => string, name: string): MakeSource<MemoryIssueSource> => {
  return (broken) => new MemoryIssueSource(contractReports(ref), CONTRACT_WRITERS, broken, name);
};

inboundSourceContract('GhIssueSource', github, (broken) => fakeGh(broken).source);
inboundSourceContract('MemoryIssueSource', github, memory(github, 'github'));
inboundSourceContract('MemoryIssueSource with keys', keyed, memory(keyed, 'tracker'));
inboundSourceContract(
  'a source that vouches for nobody',
  keyed,
  (broken) => new MemoryIssueSource(contractReports(keyed), [], broken, 'alerts'),
);
issueSourceContract('GhIssueSource', github, (broken) => fakeGh(broken).source);
issueSourceContract('MemoryIssueSource', github, memory(github, 'github'));
issueSourceContract('MemoryIssueSource with keys', keyed, memory(keyed, 'tracker'));

describe('GhIssueSource', () => {
  it('names the repository and runs outside the project', async () => {
    const { source, log } = fakeGh(false, { GH_REPO: 'other/repo', GH_HOST: 'example.invalid' });
    await source.waiting(live());
    await source.read('1', live());
    const calls = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { args: string[]; cwd: string });
    for (const call of calls) {
      expect(call.args).toContain(call.args[0] === 'api' ? '--hostname' : 'github.com/sample/repo');
      expect(call.cwd).not.toBe(process.cwd());
    }
  });

  it('says when its list of reports was cut', async () => {
    // Three more are open, two of them with the label, which GitHub's search may not know yet.
    const more = Array.from({ length: 97 }, (_, at) => sampleIssue(at + 5, { labels: [] }));
    const cut = await fakeGh(false, {}, more).source.unsorted(live());
    expect([cut.reports.length, cut.complete]).toEqual([98, false]);
    const whole = await fakeGh(false, {}, more.slice(1)).source.unsorted(live());
    expect(whole.complete).toBe(true);
  });

  it('refuses an answer for another repository or a pull request', async () => {
    const { source } = fakeGh(false, {}, [
      sampleIssue(5, { url: 'https://github.com/sample/repo/pull/5' }),
      sampleIssue(6, { url: 'https://github.com/other/repo/issues/6' }),
    ]);
    await expect(source.read('5', live())).rejects.toBeInstanceOf(InboundSourceError);
    await expect(source.read('6', live())).rejects.toBeInstanceOf(InboundSourceError);
  });

  it('takes the oldest issue first, by its number', async () => {
    const { source } = fakeGh(false, {}, [sampleIssue(10), sampleIssue(9)]);
    const refs = (await source.waiting(live())).map(({ ref }) => ref);
    expect(refs).toEqual(['1', '4', '9', '10']);
  });

  it('matches the repository without regard to case', async () => {
    const { source } = fakeGh(false, {}, [], 'Sample/Repo');
    await expect(source.read('1', live())).resolves.toMatchObject({ ref: '1' });
  });

  it('never asks about a bot or an unusual login', async () => {
    const { source, log } = fakeGh(false);
    await expect(source.mayStart('app/sample-bot', live())).resolves.toBe(false);
    await expect(source.mayStart('../x', live())).resolves.toBe(false);
    expect(() => readFileSync(log, 'utf8')).toThrow();
  });

  it.each(['ABC-1', '-R', '0', '1/2', 'https://github.com/other/repo/issues/1', ''])(
    'never asks gh for %j, which is no issue number',
    async (ref) => {
      const { source, log } = fakeGh(false);
      await expect(source.read(ref, live())).rejects.toBeInstanceOf(InboundSourceError);
      expect(() => readFileSync(log, 'utf8')).toThrow();
    },
  );

  it('refuses a relative gh or a repository that is not owner/name', () => {
    const env = {};
    expect(
      () => new GhIssueSource({ executable: { file: 'gh', args: [] }, repo: REPO, env }),
    ).toThrow(InboundSourceError);
    expect(
      () =>
        new GhIssueSource({
          executable: { file: process.execPath, args: [] },
          repo: 'a/b/c',
          env,
        }),
    ).toThrow(InboundSourceError);
  });
});
