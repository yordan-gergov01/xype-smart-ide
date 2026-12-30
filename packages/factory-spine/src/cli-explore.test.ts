import { readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { answer, fakeExplorer, ORDERS_FINDING } from '#spine/testing/explorer-harness.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import { MemoryProposalHost } from '#spine/testing/memory-proposal-host.ts';
import {
  folder,
  home,
  repo,
  spine,
  useSampleFactory,
  verifyConfig,
} from '#spine/testing/orchestrator-harness.ts';

const LIMITS = {
  model: 'claude-sonnet-5-5',
  max_turns: 60,
  max_budget_usd: 3,
  max_minutes: 30,
  max_proposals: 2,
};
const config = (address = 'https://test.example.com') => verifyConfig(address, { explore: LIMITS });

useSampleFactory(() => config());

/** The command line with an explorer that reports the planted problem every night. */
function commandLine(host = new MemoryProposalHost()) {
  const said = { out: [] as string[], err: [] as string[], asked: [] as string[] };
  const unused = () => Promise.reject(new Error('not used here'));
  const runs: number[] = [];
  const wiring = (answers: boolean[]): FactoryWiring => {
    const { runner } = fakeExplorer([answer([], [ORDERS_FINDING])]);
    const run = runner.run.bind(runner);
    runner.run = (stage, signal) => {
      runs.push(1);
      return run(stage, signal);
    };
    return {
      claude: {
        auth: new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' }),
        models: new FakeClaudeModels(),
        runner,
      },
      boxes: new FakeBoxes(),
      gate: new FakeGate('pass'),
      browser: new FakeBrowserChecker(({ steps }) =>
        JSON.stringify(steps.at(-1)) === JSON.stringify(ORDERS_FINDING.expected)
          ? 'not-found'
          : 'pass',
      ),
      xypeHome: home,
      login: unused,
      confirm: (question) => {
        said.asked.push(question);
        return Promise.resolve(answers.shift() ?? false);
      },
      ask: unused,
      signal: new AbortController().signal,
      watch: new Map(),
      issues: unused,
      host: unused,
      proposals: () => Promise.resolve(host),
      line: () => Promise.reject(new Error('unused')),
      accounts: new MemoryAccountStore(),
      watchEvery: 0,
    };
  };
  const cli = (command: string, answers: boolean[] = [], interactive = true): Promise<number> =>
    main([command], {
      out: (text) => said.out.push(text),
      err: (text) => said.err.push(text),
      interactive,
      cwd: repo,
      wiring: wiring(answers),
    });
  return { ...said, cli, host, runs };
}

describe('explore', { timeout: 60_000 }, () => {
  it('asks before it spends, and shows each issue before it creates any', async () => {
    const { cli, out, asked, host, runs } = commandLine();
    expect(await cli('explore', [false])).toBe(0);
    expect(runs).toHaveLength(0);
    const plan = out.join('\n');
    expect(plan).toContain('claude-sonnet-5-5, at most 60 turns and $3.00');
    expect(plan).toContain('at most 30 minutes');
    expect(plan).toContain('opens only https://test.example.com');
    expect(plan).toContain('at most 2 on github.com/sample/repo, without the label factory');
    expect(await cli('explore', [true, false])).toBe(0);
    expect(host.issues).toHaveLength(0);
    expect(asked.at(-1)).toBe('Create these 1 issues on github.com/sample/repo? [y/N] ');
    expect(out.join('\n')).toContain('=== Explorer: the orders page shows an internal error');
    expect(await cli('explore', [true, true])).toBe(0);
    expect(host.issues).toHaveLength(1);
    // The next night knows it, whatever became of it.
    expect(await cli('explore', [true, true])).toBe(0);
    expect(host.issues).toHaveLength(1);
    expect(out.at(-1)).toContain('0 new problems');
  });

  it('creates nothing without a terminal, while a job runs, or without knowing the past', async () => {
    const { cli, err, runs, host } = commandLine();
    expect(await cli('explore', [true, true], false)).toBe(1);
    expect(err.at(-1)).toContain('interactive terminal');
    await spine.create(5);
    await folder.write('issue-5', 'run.lock', `${String(process.pid)}\n`);
    expect(await cli('explore', [true, true])).toBe(1);
    expect(err.at(-1)).toContain('issue-5 is running');
    const broken = commandLine(new MemoryProposalHost({ broken: true }));
    await rm(folder.path('issue-5', 'run.lock'));
    expect(await broken.cli('explore', [true, true])).toBe(1);
    expect([...runs, ...broken.runs, ...host.issues]).toHaveLength(0);
  });

  it('needs its block in the config', async () => {
    await commitFiles(repo, verifyConfig('https://test.example.com'));
    const { cli, err } = commandLine();
    expect(await cli('explore', [true])).toBe(1);
    expect(err.at(-1)).toContain('explore needs the blocks');
  });
});

describe('explore-unattended', { timeout: 60_000 }, () => {
  it('runs only after a person watched a night and allowed it, with the same settings', async () => {
    const { cli, err, host, runs, asked } = commandLine();
    expect(await cli('explore-unattended', [], false)).toBe(1);
    expect(err.at(-1)).toContain('not allowed with these settings');
    expect(await cli('allow-unattended-explore', [true])).toBe(1);
    expect(err.at(-1)).toContain('run explore once');
    expect(runs).toHaveLength(0);
    await cli('explore', [true, false]);
    expect(await cli('allow-unattended-explore', [true], false)).toBe(1);
    expect(await cli('allow-unattended-explore', [true])).toBe(0);
    const before = asked.length;
    expect(await cli('explore-unattended', [], false)).toBe(0);
    expect(asked).toHaveLength(before);
    expect(host.issues).toHaveLength(1);
    // Another address was never agreed to.
    const spent = runs.length;
    await commitFiles(repo, config('https://other.example.com'));
    expect(await cli('explore-unattended', [], false)).toBe(1);
    expect(runs).toHaveLength(spent);
    // Going back to the settings that were allowed does not bring the permission back.
    await commitFiles(repo, config());
    expect(await cli('explore-unattended', [], false)).toBe(1);
    expect(runs).toHaveLength(spent);
  });

  it('ends its permission when its block is taken out of the config', async () => {
    const { cli, err, runs } = commandLine();
    await cli('explore', [true, false]);
    await cli('allow-unattended-explore', [true]);
    const spent = runs.length;
    await commitFiles(repo, verifyConfig('https://test.example.com'));
    expect(await cli('explore-unattended', [], false)).toBe(1);
    await commitFiles(repo, config());
    expect(await cli('explore-unattended', [], false)).toBe(1);
    expect(err.at(-1)).toContain('not allowed with these settings');
    expect(runs).toHaveLength(spent);
  });

  it('ends its permission when the repository labels its issues for the factory', async () => {
    const { cli, err } = commandLine(new MemoryProposalHost({ autoLabels: ['factory'] }));
    await cli('explore', [true, false]);
    await cli('allow-unattended-explore', [true]);
    expect(await cli('explore-unattended', [], false)).toBe(1);
    expect(err.at(-1)).toContain('label factory');
    expect(await cli('explore-unattended', [], false)).toBe(1);
    expect(err.at(-1)).toContain('not allowed');
  });

  it('leaves nothing on disk of what pages showed', async () => {
    const { cli } = commandLine();
    await cli('explore', [true, false]);
    const [key = ''] = await readdir(join(home, 'explore'));
    expect((await readdir(join(home, 'explore', key))).sort()).toEqual(['explorer.md', 'watched']);
  });

  it('can be taken back, and goes on after a night that was cut off', async () => {
    const { cli, host } = commandLine();
    await cli('explore', [true, false]);
    await cli('allow-unattended-explore', [true]);
    const [key = ''] = await readdir(join(home, 'explore'));
    const lock = join(home, 'explore', key, 'lock');
    await writeFile(lock, `${String(process.pid)} ${String(Date.now())} x\n`);
    expect(await cli('explore-unattended', [], false)).toBe(1);
    // A clock that was set back proves nothing.
    await writeFile(lock, `${String(process.pid)} ${String(Date.now() + 9e6)} x\n`);
    expect(await cli('explore-unattended', [], false)).toBe(1);
    // The same process id, from before the last start of the machine.
    await writeFile(lock, `${String(process.pid)} 1000 x\n`);
    expect(await cli('explore-unattended', [], false)).toBe(0);
    expect(host.issues).toHaveLength(1);
    // Cut off while the lock was written.
    await writeFile(lock, '');
    expect(await cli('explore-unattended', [], false)).toBe(1);
    await utimes(lock, 1, 1);
    expect(await cli('explore-unattended', [], false)).toBe(0);
    await cli('allow-unattended-explore', [false]);
    expect(await cli('explore-unattended', [], false)).toBe(1);
  });
});
