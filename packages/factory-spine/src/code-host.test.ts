import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { parsePull } from '#spine/code-host.ts';
import { CodeHostError, FactoryError } from '#spine/errors.ts';
import { GhCodeHost } from '#spine/gh-code-host.ts';
import { git, gitValue } from '#spine/git.ts';
import { ghCredentials } from '#spine/push.ts';
import {
  codeHostContract,
  type HostSetup,
  type HostUnderTest,
} from '#spine/testing/code-host-contract.ts';
import { commitFiles, removeTestDir, sampleRepo } from '#spine/testing/git-repo.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-gh.mjs', import.meta.url));
const live = (): AbortSignal => new AbortController().signal;
const folders: string[] = [];

interface HostData {
  readonly pulls: { title: string; state: string; merged_at: string | null }[];
  readonly statuses: Record<string, unknown>[];
}

afterAll(async () => {
  for (const dir of folders) await removeTestDir(dir);
});

/** A `GhCodeHost` over `node fake-gh.mjs` that pushes to a bare repository on this machine. */
async function fakeGh({
  published,
  broken,
}: HostSetup): Promise<HostUnderTest & { remote: string; data: string; log: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'xype-host-'));
  folders.push(dir);
  const [remote, data, log] = [join(dir, 'r.git'), join(dir, 'data.json'), join(dir, 'log.jsonl')];
  await git(dir, ['init', '-q', '--bare', remote]);
  const start = { repo: 'sample/repo', issues: [], writers: [], broken, remote };
  await writeFile(data, JSON.stringify({ ...start, published: [published] }));
  const host = new GhCodeHost({
    executable: { file: process.execPath, args: [FAKE] },
    repo: 'sample/repo',
    env: { PATH: process.env.PATH ?? '', FAKE_GH_DATA: data, FAKE_GH_LOG: log, GH_REPO: 'x/y' },
    pushUrl: remote,
  });
  const settle: HostUnderTest['settle'] = (number, state) => {
    const now = JSON.parse(readFileSync(data, 'utf8')) as HostData;
    const pull = now.pulls[number - 1];
    if (pull === undefined) throw new Error('no such pull request');
    pull.state = 'closed';
    pull.merged_at = state === 'merged' ? '2026-12-23T00:00:00Z' : null;
    writeFileSync(data, JSON.stringify(now));
  };
  return { host, settle, remote, data, log };
}

/** A repository with one commit. */
async function oneCommit(): Promise<{ repository: string; sha: string }> {
  const repository = await sampleRepo({ 'a.txt': 'a\n' });
  folders.push(repository);
  return { repository, sha: await commitFiles(repository, { 'a.txt': 'b\n' }) };
}

codeHostContract('GhCodeHost', fakeGh);
it('reports what the repository forbids, and no write access it cannot see', async () => {
  const { host, data } = await fakeGh({ published: '', broken: false });
  const start = JSON.parse(readFileSync(data, 'utf8')) as Record<string, unknown>;
  const settings = { has_issues: false, allow_squash_merge: false, permissions: null };
  writeFileSync(data, JSON.stringify({ ...start, settings }));
  const nothing = { canWrite: false, issues: false, squash: false };
  await expect(host.facts(live())).resolves.toEqual(nothing);
});

codeHostContract('MemoryCodeHost', ({ published, broken }) => {
  const host = new MemoryCodeHost({ published: [published], broken });
  return Promise.resolve({
    host,
    settle: (number, state) => {
      host.settle(number, state);
    },
  });
});

describe('GhCodeHost', { timeout: 60_000 }, () => {
  const branch = 'factory/issue-5';

  it("pushes past the project's own git config and hooks", async () => {
    const { repository, sha } = await oneCommit();
    const { host, remote } = await fakeGh({ published: sha, broken: false });
    // What a stage could plant to send the work, or the sign-in, elsewhere.
    await git(repository, ['config', 'url./xype-no-such-folder/.insteadOf', remote]);
    await writeFile(join(repository, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nexit 1\n', {
      mode: 0o755,
    });
    await host.push({ repository, sha, branch, known: [] }, live());
    expect(await gitValue(remote, ['for-each-ref', '--format=%(refname) %(objectname)'])).toBe(
      `refs/heads/${branch} ${sha}`,
    );
  });

  it('sends texts through a file and marks the evidence check', async () => {
    const { repository, sha } = await oneCommit();
    const { host, data, log } = await fakeGh({ published: sha, broken: false });
    await host.push({ repository, sha, branch, known: [] }, live());
    await host.confirmEvidence(sha, 'risk low', live());
    for (const title of ['one', 'two']) {
      await host.openPull({ branch, into: 'master', title, body: 'BODY' }, live());
    }
    const { pulls, statuses } = JSON.parse(await readFile(data, 'utf8')) as HostData;
    expect(pulls.map((pull) => pull.title)).toEqual(['two']);
    expect(statuses).toEqual([
      { sha, state: 'success', context: 'factory/evidence', description: 'risk low' },
    ]);
    const calls = (await readFile(log, 'utf8')).trim().split('\n');
    expect(calls.join('\n')).not.toContain('BODY');
    expect(calls.every((line) => line.includes('"github.com"'))).toBe(true);
  });

  it('reports a push that failed without its address', async () => {
    const { repository, sha } = await oneCommit();
    const host = new GhCodeHost({
      executable: { file: process.execPath, args: [FAKE] },
      repo: 'sample/repo',
      env: {},
      pushUrl: join(repository, 'missing.git'),
    });
    const failed = await host
      .push({ repository, sha, branch, known: [] }, live())
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(CodeHostError);
    expect((failed as Error).message).toMatch(/^git could not reach the code host/);
    expect((failed as Error).message).not.toContain('missing.git');
  });

  it('pushes from a shallow clone', async () => {
    const { repository, sha } = await oneCommit();
    const dir = await mkdtemp(join(tmpdir(), 'xype-shallow-'));
    folders.push(dir);
    const url = `file://${repository.replaceAll('\\', '/').replace(/^(?=[A-Za-z]:)/, '/')}`;
    await git(dir, ['clone', '-q', '--depth', '1', url, 'clone']);
    const { host, remote } = await fakeGh({ published: sha, broken: false });
    // GitHub already has the history the clone lacks.
    await git(repository, ['push', '-q', remote, 'HEAD:refs/heads/master']);
    const clone = join(dir, 'clone');
    const mine = await commitFiles(clone, { 'a.txt': 'c\n' });
    await host.push({ repository: clone, sha: mine, branch, known: [] }, live());
    expect(await gitValue(remote, ['rev-parse', `refs/heads/${branch}`])).toBe(mine);
  });

  it('gives git a gh whose path has spaces and quotes', async () => {
    const dir = await mkdtemp(join(tmpdir(), "xype gh'"));
    folders.push(dir);
    const helper = join(dir, 'helper.mjs');
    await writeFile(
      helper,
      "if (process.argv.slice(2).join(' ') === 'auth git-credential get')\n" +
        "  process.stdout.write('username=sample\\npassword=sample\\n');\n",
    );
    const flags = ghCredentials({ file: process.execPath, args: [helper] });
    const ask = "!printf 'protocol=https\\nhost=example.invalid\\n\\n' | git credential fill";
    const { stdout } = await git(dir, [...flags, '-c', `alias.ask=${ask}`, 'ask']);
    expect(stdout).toContain('username=sample');
  });
});

describe('parsePull', () => {
  it.each([
    '',
    '[]',
    '{"number":0,"url":"https://a.invalid/1","head":"x","into":"y"}',
    '{"number":1,"url":"file:x","head":"x","into":"y"}',
    '{"number":1,"url":"https://a.invalid/1","head":"x"}',
  ])('refuses %j', (text) => {
    expect(() => parsePull(text)).toThrow(FactoryError);
  });
});
