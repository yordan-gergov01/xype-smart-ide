import { rm, writeFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
import { FakeBrowserChecker, type CheckScript } from '#spine/testing/fake-browser-checker.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import {
  home,
  repo,
  spine,
  throughApproval,
  useSampleFactory,
  verifyConfig,
} from '#spine/testing/orchestrator-harness.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';

useSampleFactory();

const ID = 'issue-5';
const ADDRESS = 'https://test.example.com';

/** The command line on issue 5, whose pull request is merged on the host. */
async function merged(script: CheckScript = 'pass') {
  const host = new MemoryCodeHost();
  const { trees } = await throughApproval({ host });
  host.settle(1, 'merged');
  const runner = new FakeRunner(recordingPath('success'), fakeAgents({}).act);
  const said = { out: [] as string[], err: [] as string[], asked: [] as string[] };
  const unused = () => Promise.reject(new Error('not used here'));
  const wiring = (yes: boolean, signedIn: boolean): FactoryWiring => ({
    claude: signedIn
      ? {
          auth: new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' }),
          models: new FakeClaudeModels(),
          runner,
        }
      : undefined,
    boxes: new FakeBoxes(),
    gate: new FakeGate('pass'),
    browser: new FakeBrowserChecker(({ steps }) => (steps.length === 1 ? 'pass' : script)),
    xypeHome: home,
    login: unused,
    confirm: (question) => {
      said.asked.push(question);
      return Promise.resolve(yes);
    },
    ask: unused,
    signal: new AbortController().signal,
    watch: new Map(),
    issues: unused,
    host: () => Promise.resolve(host),
    proposals: unused,
    line: () => Promise.reject(new Error('unused')),
    accounts: new MemoryAccountStore(),
    watchEvery: 0,
  });
  const cli = (args: string[], { yes = true, signedIn = true } = {}): Promise<number> =>
    main(args, {
      out: (text) => said.out.push(text),
      err: (text) => said.err.push(text),
      interactive: true,
      cwd: repo,
      wiring: wiring(yes, signedIn),
    });
  const tree = () => lstatIfAny(trees.place(ID).path);
  return { ...said, cli, runner, tree, trees };
}

describe('a project without an address', { timeout: 120_000 }, () => {
  it('skips the stage visibly and finishes, also when it was cut off in between', async () => {
    const { cli, out, runner, tree } = await merged();
    // As if the command had ended right after the merge was recorded.
    await spine.decide(ID, { type: 'merge.done' });
    expect(await cli(['run', ID], { signedIn: false })).toBe(0);
    expect(out).toEqual([
      'issue-5: verify skipped: .factory/config.json names no address to check at',
      'issue-5\tverify\tdone',
    ]);
    expect(runner.runs).toHaveLength(0);
    expect(await tree()).toBeUndefined();
  });
});

describe('a project with an address', { timeout: 120_000 }, () => {
  it('asks whether the change is deployed, checks it, and lets a person close the job', async () => {
    await commitFiles(repo, verifyConfig(ADDRESS));
    const { cli, out, err, asked, runner, tree } = await merged('mismatch');
    expect(await cli(['mark-merged', ID])).toBe(0);
    expect(out.join('\n')).toContain('once the change is deployed, run issue-5');
    expect(await cli(['cancel', ID])).toBe(1);
    expect(err.at(-1)).toContain('finish-unverified ends it');
    expect(await cli(['run', ID], { yes: false })).toBe(0);
    expect(runner.runs).toHaveLength(0);
    const plan = out.join('\n');
    expect(plan).toContain(`browser opens only ${ADDRESS}`);
    expect(plan).toContain('claude-sonnet-5-5, at most 30 turns and $1.50');
    expect(plan).not.toContain('pushes factory/');
    expect(await cli(['run', ID])).toBe(0);
    expect(out.at(-1)).toBe('issue-5\tverify\tneeds-human');
    expect(await cli(['finish-unverified', ID], { yes: false })).toBe(0);
    expect(out.join('\n')).toContain('## C1: failed');
    expect((await spine.get(ID)).status).toBe('needs-human');
    expect(await cli(['finish-unverified', ID])).toBe(0);
    expect(asked.at(-1)).toContain('although not every criterion is proven');
    expect(out.at(-1)).toBe('issue-5\tverify\tdone');
    expect(await tree()).toBeUndefined();
  });

  it('goes no further on a held job, but lets a person close it', async () => {
    await commitFiles(repo, verifyConfig(ADDRESS));
    const { cli, out, err, trees } = await merged();
    expect(await cli(['mark-merged', ID])).toBe(0);
    await writeFile(trees.trial.hold, 'git/config\n');
    expect(await cli(['run', ID])).toBe(1);
    expect(err.at(-1)).toContain('the trial of the checks changed git/config');
    await new JobFolder(repo).write(ID, 'integrity-hold.txt', 'jobs/issue-5/pull.json\n');
    expect(await cli(['finish-unverified', ID], { yes: false })).toBe(0);
    await rm(trees.trial.hold);
    expect(await cli(['resume', ID])).toBe(1);
    expect(err.at(-1)).toContain('an earlier step changed jobs/issue-5/pull.json');
    expect(await cli(['finish-unverified', ID])).toBe(0);
    expect(out).toContain('issue-5: nothing was checked in a browser');
    expect((await spine.get(ID)).status).toBe('done');
  });
});
