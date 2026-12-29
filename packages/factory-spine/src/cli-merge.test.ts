import { rm } from 'node:fs/promises';

import { beforeEach, describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { MemoryProposalHost } from '#spine/testing/memory-proposal-host.ts';
import {
  approve,
  factory,
  folder,
  home,
  live,
  repo,
  spine,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';

const ID = 'issue-5';
let host: MemoryCodeHost;
let said: string[];
let questions: string[];
/** Happens while the person reads the question. */
let meanwhile: () => Promise<unknown>;

const cli = (command: string, answer = true, interactive = true): Promise<number> =>
  main([command, ID], {
    out: (line) => said.push(line),
    err: (line) => said.push(line),
    interactive,
    cwd: repo,
    clock: new FakeClock(),
    wiring: {
      claude: undefined,
      boxes: new FakeBoxes(),
      gate: new FakeGate('pass'),
      browser: new FakeBrowserChecker(),
      proposals: () => Promise.resolve(new MemoryProposalHost()),
      line: () => Promise.reject(new Error('unused')),
      accounts: new MemoryAccountStore(),
      xypeHome: home,
      login: () => Promise.resolve(1),
      confirm: async (question) => {
        questions.push(question);
        await meanwhile();
        return answer;
      },
      ask: () => Promise.resolve(''),
      signal: live(),
      watch: new Map(),
      issues: () => Promise.reject(new Error('not used')),
      host: () => Promise.resolve(host),
      watchEvery: 0,
    },
  });

describe('xype-factory merge', { timeout: 120_000 }, () => {
  useSampleFactory();

  beforeEach(async () => {
    host = new MemoryCodeHost();
    said = [];
    questions = [];
    meanwhile = () => Promise.resolve();
    const { orchestrator } = await factory({ host });
    await spine.create(5);
    await orchestrator.run(ID, live());
    expect(await cli('merge')).toBe(1);
    expect(said.at(-1)).toBe('issue-5 has no pull request that waits');
    await approve();
    await orchestrator.run(ID, live());
  }, 120_000);

  it('merges the commit the evidence covers once the person agrees, and records it', async () => {
    expect(await cli('merge', true, false)).toBe(1);
    expect(await cli('merge', false)).toBe(0);
    expect(host.pulls[0]?.state).toBe('open');
    expect((await spine.get(ID)).status).toBe('waiting-human');
    expect(await cli('merge')).toBe(0);
    const head = host.branches.get('factory/issue-5') ?? '';
    expect(questions.at(-1)).toBe('Merge this pull request of issue-5? [y/N] ');
    expect(said).toContain(`https://github.com/sample/repo/pull/1 at commit ${head} into master`);
    expect(host.pulls[0]?.state).toBe('merged');
    expect(said.at(-2)).toContain('verify skipped');
    expect(said.at(-1)).toBe('issue-5\tverify\tdone');
  });

  it('refuses a branch that moved or a closed pull request, and asks nothing', async () => {
    const pushed = host.branches.get('factory/issue-5') ?? '';
    host.branches.set('factory/issue-5', 'f'.repeat(40));
    expect(await cli('merge')).toBe(1);
    expect(said.at(-1)).toContain('commits the evidence does not cover');
    host.branches.set('factory/issue-5', pushed);
    host.settle(1, 'closed');
    expect(await cli('merge')).toBe(1);
    expect(said.at(-1)).toContain('it was closed');
    expect(questions).toHaveLength(0);
  });

  it('merges nothing when the job moved while the question was open', async () => {
    meanwhile = () => spine.decide(ID, { type: 'cancel' });
    expect(await cli('merge')).toBe(1);
    expect(host.pulls[0]?.state).toBe('open');
    expect((await spine.get(ID)).status).toBe('rejected');
  });

  it('decides nothing on a job whose record was touched, or while something shared was', async () => {
    await folder.write(ID, 'integrity-hold.txt', 'jobs/issue-5/pull.json\n');
    for (const command of ['merge', 'mark-merged', 'request-spec-changes']) {
      expect(await cli(command)).toBe(1);
      expect(said.at(-1)).toContain('an earlier step changed jobs/issue-5/pull.json');
    }
    await folder.write(ID, 'integrity-hold.txt', '');
    await rm(folder.path(ID, 'integrity-hold.txt'));
    await spine.create(6);
    await folder.write('issue-6', 'integrity-hold.txt', 'git/hooks\n');
    expect(await cli('merge')).toBe(1);
    expect(said.at(-1)).toContain('issue-6: an earlier step changed git/hooks');
    expect(questions).toHaveLength(0);
    expect(await cli('cancel')).toBe(0);
  });

  it('keeps the job waiting when the host refuses, and records a merge whose answer was lost', async () => {
    host.failNext = 'merge';
    expect(await cli('merge')).toBe(1);
    expect((await spine.get(ID)).status).toBe('waiting-human');
    host.loseNext = 'merge';
    expect(await cli('merge')).toBe(1);
    expect(await cli('merge')).toBe(0);
    expect((await spine.get(ID)).status).toBe('done');
    expect(questions).toHaveLength(2);
  });
});
