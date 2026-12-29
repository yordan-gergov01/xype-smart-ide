import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import {
  folder,
  home,
  repo,
  spine,
  throughApproval,
  useSampleFactory,
  verifyConfig,
} from '#spine/testing/orchestrator-harness.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';

const ID = 'issue-5';
const PREVIEW = { address: 'https://pr-{number}.example.com', version: '/version.txt' };
const SIGN_IN = {
  path: '/login',
  user: 'Email',
  password: 'Password',
  button: 'Sign in',
  done: 'Log out',
};
const config = (verify: object) => verifyConfig('https://test.example.com', {}, verify);

useSampleFactory(() => config({ preview: PREVIEW }));

let accounts: MemoryAccountStore;
let host: MemoryCodeHost;
let said: string[];
let asked: (readonly [question: string, hidden: boolean])[];
let browser: FakeBrowserChecker;
beforeEach(() => {
  accounts = new MemoryAccountStore();
  host = new MemoryCodeHost();
  browser = new FakeBrowserChecker();
  said = [];
  asked = [];
});
/** Whatever a command did, the password is in nothing it said. */
afterEach(() => {
  expect(said.join('\n')).not.toContain('Tr0ub4dor');
});

interface Person {
  readonly yes?: boolean;
  readonly interactive?: boolean;
  readonly types?: readonly string[];
}

function cli(args: string[], { yes = true, interactive = true, types = [] }: Person = {}) {
  const typed = [...types];
  const unused = () => Promise.reject(new Error('not used here'));
  const runner = new FakeRunner(recordingPath('success'), fakeAgents({}).act);
  const wiring: FactoryWiring = {
    claude: {
      auth: new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' }),
      models: new FakeClaudeModels(),
      runner,
    },
    boxes: new FakeBoxes(),
    gate: new FakeGate('pass'),
    browser,
    xypeHome: home,
    login: unused,
    confirm: () => Promise.resolve(yes),
    ask: unused,
    line: (question, hidden) => {
      asked.push([question, hidden]);
      return Promise.resolve(typed.shift() ?? '');
    },
    accounts,
    signal: new AbortController().signal,
    watch: new Map(),
    issues: unused,
    host: () => Promise.resolve(host),
    proposals: unused,
    watchEvery: 0,
  };
  const say = (text: string) => said.push(text);
  return main(args, { out: say, err: say, interactive, cwd: repo, wiring });
}

describe('check-preview', { timeout: 120_000 }, () => {
  it('shows the plan, asks, checks and leaves the job for the person to merge', async () => {
    await throughApproval({ host });
    expect(await cli(['check-preview', ID], { interactive: false })).toBe(1);
    expect(await cli(['check-preview', ID], { yes: false })).toBe(0);
    expect(browser.runs).toHaveLength(0);
    const plan = said.join('\n');
    const head = host.branches.get(`factory/${ID}`) ?? '';
    expect(plan).toContain('browser opens only https://pr-1.example.com, without a sign-in');
    expect(plan).toContain(`commit  ${head}`);
    expect(plan).toContain('factory/preview');
    expect(await cli(['check-preview', ID])).toBe(0);
    expect(said.at(-2)).toBe(
      'Browser checks before the merge: 1 of 1 criteria passed on this commit.',
    );
    expect(await spine.get(ID)).toMatchObject({ stage: 'merge', status: 'waiting-human' });
    // The merge question carries it, above the line the panel compares.
    said = [];
    await cli(['merge', ID], { yes: false });
    expect(said[0]).toContain('1 of 1 criteria passed on this commit');
    expect(said[1]).toMatch(/^https:.* at commit /);
  });

  it('is refused on a held job, and for one that does not wait', async () => {
    await throughApproval({ host });
    await folder.write(ID, 'integrity-hold.txt', 'git/hooks\n');
    expect(await cli(['check-preview', ID])).toBe(1);
    expect(said.at(-1)).toContain('an earlier step changed git/hooks');
    await folder.write(ID, 'integrity-hold.txt', '');
    await spine.create(6);
    expect(await cli(['check-preview', 'issue-6'])).toBe(1);
    expect(browser.runs).toHaveLength(0);
  });
});

describe('a project without an address for pull requests', { timeout: 120_000 }, () => {
  beforeEach(() => commitFiles(repo, config({})));

  it('keeps the merge as it was', async () => {
    await throughApproval({ host });
    expect(await cli(['check-preview', ID])).toBe(1);
    expect(said.at(-1)).toContain('verify.preview names no address');
    said = [];
    await cli(['merge', ID], { yes: false });
    expect(said[0]).toMatch(/^https:.* at commit /);
  });
});

describe('the test account', { timeout: 60_000 }, () => {
  const types = [' tester@a.example ', 'Tr0ub4dor three '];

  it('is explained, asked for without showing the password, kept and forgotten', async () => {
    await commitFiles(repo, config({ preview: PREVIEW, sign_in: SIGN_IN }));
    expect(await cli(['save-test-account'], { types, interactive: false })).toBe(1);
    expect(asked).toHaveLength(0);
    expect(await cli(['save-test-account'], { types })).toBe(0);
    expect(asked.map(([, hidden]) => hidden)).toEqual([false, true]);
    const text = said.join('\n');
    expect(text).toContain('https://test.example.com/login');
    expect(text).toContain('https://pr-{number}.example.com/login');
    expect(text).toContain('could read it there');
    const [saved] = [...accounts.saved.values()].flatMap((all) => [...all.values()]);
    // A password may end in a space; a name does not.
    expect(saved).toMatchObject({ name: 'tester@a.example', password: 'Tr0ub4dor three ' });
    expect(await cli(['forget-test-account'])).toBe(0);
    expect(accounts.saved.size).toBe(0);
    expect(await cli(['forget-test-account'])).toBe(0);
    expect(said.at(-1)).toBe('None was saved.');
  });

  it('is kept for open jobs too, which hold on to the settings they started with', async () => {
    await commitFiles(repo, config({ preview: PREVIEW, sign_in: SIGN_IN }));
    await spine.create(5);
    const [old = ''] = Object.values(config({ preview: PREVIEW, sign_in: SIGN_IN }));
    await folder.write(ID, 'base/config.json', old);
    await commitFiles(repo, config({ preview: PREVIEW, sign_in: { ...SIGN_IN, path: '/enter' } }));
    expect(await cli(['save-test-account'], { types })).toBe(0);
    expect(said.join('\n')).toMatch(/example\.com\/enter[^]*example\.com\/login/);
    expect([...accounts.saved.values()].map((all) => all.size)).toEqual([2]);
  });

  it('is never asked for while a job is held, and can be forgotten even then', async () => {
    await commitFiles(repo, config({ sign_in: SIGN_IN }));
    await spine.create(5);
    for (const names of ['spine/credential.ps1\n', 'jobs/issue-5/base/config.json\n']) {
      await folder.write(ID, 'integrity-hold.txt', names);
      expect(await cli(['save-test-account'], { types })).toBe(1);
      expect(said.at(-1)).toContain(names.trim());
    }
    expect(asked).toHaveLength(0);
    expect(await cli(['forget-test-account'])).toBe(0);
  });

  it('is not asked for without a sign-in page, and an empty one is not kept', async () => {
    expect(await cli(['save-test-account'], { types })).toBe(1);
    expect(asked).toHaveLength(0);
    await commitFiles(repo, config({ sign_in: SIGN_IN }));
    expect(await cli(['save-test-account'], { types: ['name', ''] })).toBe(1);
    expect(said.at(-1)).toContain('the password is empty');
    expect(accounts.saved.size).toBe(0);
  });
});
