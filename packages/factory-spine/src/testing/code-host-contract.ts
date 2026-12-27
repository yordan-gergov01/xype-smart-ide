import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { CodeHost } from '#spine/code-host.ts';
import { CodeHostError } from '#spine/errors.ts';
import { commitFiles, removeTestDir, sampleRepo } from '#spine/testing/git-repo.ts';

export interface HostUnderTest {
  readonly host: CodeHost;
  /** A person merges or closes the pull request on the host. */
  readonly settle: (number: number, state: 'merged' | 'closed') => void;
}

export interface HostSetup {
  /** The only commit on the default branch. */
  readonly published: string;
  readonly broken: boolean;
}

const live = (): AbortSignal => new AbortController().signal;
const BRANCH = 'factory/issue-5';
const draft = (title: string) => ({ branch: BRANCH, into: 'master', title, body: 'Sample.\n' });

type Make = (setup: HostSetup) => Promise<HostUnderTest>;

let repository: string;
let commits: string[];

const commit = (at: number): string => commits[at] ?? '';
const push = (host: CodeHost, at: number, ...known: number[]): Promise<void> =>
  host.push({ repository, branch: BRANCH, sha: commit(at), known: known.map(commit) }, live());

function branchBehaviour(ready: (broken?: boolean) => Promise<HostUnderTest>): void {
  it('says what the repository allows', async () => {
    const { host } = await ready();
    const allowed = { canWrite: true, issues: true, squash: true };
    await expect(host.facts(live())).resolves.toEqual(allowed);
  });

  it('knows which commits the default branch holds', async () => {
    const { host } = await ready();
    const branch = await host.defaultBranch(live());
    expect(branch).toBe('master');
    await expect(host.contains(branch, commit(0), live())).resolves.toBe(true);
    await expect(host.contains(branch, commit(1), live())).resolves.toBe(false);
  });

  it('pushes again, and replaces only what the factory pushed', async () => {
    const { host } = await ready();
    await push(host, 2);
    await push(host, 2);
    await expect(push(host, 1)).rejects.toBeInstanceOf(CodeHostError);
    await push(host, 1, 2);
    expect((await host.openPull(draft('one'), live())).head).toBe(commit(1));
  });
}

function pullBehaviour(ready: (broken?: boolean) => Promise<HostUnderTest>): void {
  it('opens one pull request per branch, and a new one after it was closed', async () => {
    const { host, settle } = await ready();
    await push(host, 1);
    await host.confirmEvidence(commit(1), 'risk low', live());
    await host.reportPreview(commit(1), false, '1 of 2 criteria passed', live());
    const first = await host.openPull(draft('one'), live());
    const url = 'https://github.com/sample/repo/pull/1';
    expect(first).toEqual({ number: 1, url, head: commit(1), into: 'master', state: 'open' });
    expect((await host.openPull(draft('two'), live())).number).toBe(1);
    settle(1, 'closed');
    expect((await host.pull(1, live())).state).toBe('closed');
    expect((await host.openPull(draft('three'), live())).number).toBe(2);
    settle(2, 'merged');
    expect((await host.pull(2, live())).state).toBe('merged');
  });

  it('merges only the commit it is told, and only once', async () => {
    const { host } = await ready();
    await push(host, 1);
    await host.openPull(draft('one'), live());
    await expect(host.merge(1, commit(2), live())).rejects.toBeInstanceOf(CodeHostError);
    expect((await host.pull(1, live())).state).toBe('open');
    await host.merge(1, commit(1), live());
    expect((await host.pull(1, live())).state).toBe('merged');
    await expect(host.merge(1, commit(1), live())).rejects.toBeInstanceOf(CodeHostError);
  });

  it('fails with CodeHostError when the host cannot answer', async () => {
    const { host } = await ready(true);
    const calls = [
      () => host.defaultBranch(live()),
      () => host.contains('master', commit(0), live()),
      () => host.confirmEvidence(commit(0), 'x', live()),
      () => host.reportPreview(commit(0), true, 'x', live()),
      () => host.openPull(draft('one'), live()),
      () => host.pull(1, live()),
      () => host.merge(1, commit(0), live()),
    ];
    for (const call of calls) await expect(call()).rejects.toBeInstanceOf(CodeHostError);
  });
}

/** The behaviour every `CodeHost` must have; `make` builds one with no branch pushed yet. */
export function codeHostContract(name: string, make: Make): void {
  describe(`CodeHost contract: ${name}`, { timeout: 60_000 }, () => {
    beforeAll(async () => {
      repository = await sampleRepo({ 'a.txt': 'a\n' });
      commits = [];
      for (const text of ['b', 'c', 'd']) {
        commits.push(await commitFiles(repository, { 'a.txt': `${text}\n` }));
      }
    });
    afterAll(() => removeTestDir(repository));

    const ready = (broken = false): Promise<HostUnderTest> =>
      make({ published: commit(0), broken });
    branchBehaviour(ready);
    pullBehaviour(ready);
  });
}
