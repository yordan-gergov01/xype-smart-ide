import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parsePull } from '#spine/code-host.ts';
import { parseFactoryConfig } from '#spine/factory-config.ts';
import { requestSpecChanges, recordMerge } from '#spine/owner-decisions.ts';
import { findBrowser, PlaywrightChecker } from '#spine/playwright-checker.ts';
import { previewNote, previewText } from '#spine/preview-check.ts';
import { purposeOf } from '#spine/test-account.ts';
import { SAMPLE_CHECKS } from '#spine/testing/fake-agents.ts';
import { FakeBrowserChecker, type CheckScript } from '#spine/testing/fake-browser-checker.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import {
  agentsRun,
  approve,
  folder,
  lines,
  live,
  spine,
  throughApproval,
  useSampleFactory,
  verifyConfig,
  type Setup,
} from '#spine/testing/orchestrator-harness.ts';
import {
  SAMPLE_ACCOUNT,
  SAMPLE_SIGN_IN,
  sampleSite,
  type SampleSite,
} from '#spine/testing/sample-site.ts';

let site: SampleSite;
beforeAll(async () => {
  site = await sampleSite();
});
afterAll(() => {
  site.close();
});
const config = () =>
  verifyConfig(
    'https://test.example.com',
    {},
    { preview: { address: site.origin, version: '/version.txt' }, sign_in: SAMPLE_SIGN_IN },
  );
useSampleFactory(config);

const ID = 'issue-5';
const read = (name: string) => folder.read(ID, name);
const head = async () => parsePull((await read('pull.json')) ?? '').head;
const note = async () => previewNote(read, await head());
const isVersion = ({ steps }: { readonly steps: readonly { readonly do: string }[] }) =>
  JSON.stringify(steps[0]).includes('/version.txt');

function accounts(): MemoryAccountStore {
  const store = new MemoryAccountStore();
  const [text = ''] = Object.values(config());
  const { verify } = parseFactoryConfig(text);
  if (verify === undefined) throw new Error('no verify block');
  const account = { ...SAMPLE_ACCOUNT, purpose: purposeOf(verify) };
  // One project per test; its name comes from the folder.
  store.read = () => Promise.resolve(account);
  return store;
}

/** A job that waits for its merge; the address answers and `state` scripts the rest. */
async function waiting(setup: Setup = {}) {
  const state = { version: [] as CheckScript[], checks: [] as CheckScript[], onCheck: () => {} };
  const browser = new FakeBrowserChecker((check) => {
    if (isVersion(check)) return state.version.shift() ?? 'pass';
    if (check.steps.length === 1) return 'pass';
    state.onCheck();
    return state.checks.shift() ?? 'pass';
  });
  const parts = await throughApproval({ browser, accounts: accounts(), ...setup });
  expect([parts.job.stage, parts.job.status]).toEqual(['merge', 'waiting-human']);
  const verifiers = () => agentsRun(parts.runner).filter((name) => name === 'verifier').length;
  return { ...parts, state, browser, verifiers };
}

describe('the checks before the merge', { timeout: 120_000 }, () => {
  it('signs in and checks the deployed commit in a real browser, and moves no job', async () => {
    const browser = new PlaywrightChecker({
      browser: findBrowser(process.env, process.platform) ?? '/no-browser',
      env: process.env,
      stepMs: 5000,
    });
    const steps = [
      { do: 'open', path: '/private' },
      { do: 'see', target: { role: 'button', name: 'Log out' } },
    ];
    const check = { criterion: 'C1', title: 'signed in', signedIn: true, steps };
    const verifier = [JSON.stringify({ checks: [check], unchecked: [] })];
    const { orchestrator, host, agents } = await waiting({ browser, answers: { verifier } });
    expect(await note()).toContain('not run');
    site.version = await head();
    const before = await read('job.json');
    const record = await orchestrator.checkPreview(ID, live());
    expect(record).toMatchObject({ head: await head(), passed: 1, total: 1 });
    expect(await read('job.json')).toBe(before);
    expect(await read('verify.md')).toBeUndefined();
    expect(await read('preview.md')).toMatch(/Signed in as the test account/);
    expect(await note()).toContain('1 of 1 criteria passed on this commit.');
    expect(host.previews.get(await head())).toEqual({
      passed: true,
      description: '1 of 1 criteria passed',
    });
    expect(agents.inputs.get('verifier')?.[0]).toContain('sign-in.md');
    // The password is in nothing the run left or said.
    const files = await readdir(folder.dir(ID), { recursive: true, withFileTypes: true });
    for (const file of files.filter((entry) => entry.isFile())) {
      const text = await readFile(join(file.parentPath, file.name), 'utf8');
      expect(text, file.name).not.toMatch(/Tr0ub4dor|tester@/);
    }
    expect(lines.join('\n')).not.toMatch(/Tr0ub4dor|tester@/);
  });

  it('records nothing for another version, before or after the checks', async () => {
    const { orchestrator, state, host, verifiers } = await waiting();
    state.version = ['not-found'];
    await expect(orchestrator.checkPreview(ID, live())).rejects.toThrow('does not show commit');
    expect(verifiers()).toBe(0);
    state.version = ['pass', 'not-found'];
    await expect(orchestrator.checkPreview(ID, live())).rejects.toThrow('does not show commit');
    expect(await read('preview.json')).toBeUndefined();
    expect(host.previews.size).toBe(0);
    // The checks were paid for once and are taken again.
    expect((await orchestrator.checkPreview(ID, live()))?.passed).toBe(1);
    expect(verifiers()).toBe(1);
  });

  it('records nothing when the pull request moves meanwhile', async () => {
    const { orchestrator, state, host } = await waiting();
    state.onCheck = () => host.branches.set(`factory/${ID}`, 'd'.repeat(40));
    await expect(orchestrator.checkPreview(ID, live())).rejects.toThrow('no longer open at');
    expect(await read('preview.json')).toBeUndefined();
    expect((await spine.get(ID)).status).toBe('waiting-human');
  });

  it('says what is not proven, and lets the verifier correct its checks the next time', async () => {
    const { orchestrator, state, host, verifiers, agents } = await waiting();
    state.checks = ['mismatch'];
    expect(await orchestrator.checkPreview(ID, live())).toMatchObject({ passed: 0, total: 1 });
    expect(await note()).toContain('the rest is NOT proven');
    expect(host.previews.get(await head())?.passed).toBe(false);
    state.checks = ['mismatch', 'pass'];
    expect(await orchestrator.checkPreview(ID, live())).toMatchObject({ passed: 1 });
    expect(verifiers()).toBe(2);
    expect(agents.inputs.get('verifier')?.[1]).toContain('previous-checks.json');
  });

  it('lets no checks be rewritten that no person has seen fail', async () => {
    const second = SAMPLE_CHECKS.replace('sample check', 'corrected check');
    const verifier = [SAMPLE_CHECKS, second];
    const { orchestrator, state, verifiers } = await waiting({ answers: { verifier } });
    state.checks = ['mismatch'];
    await orchestrator.checkPreview(ID, live());
    // The corrected checks fail too, but the deployment changes and nothing is recorded.
    state.checks = ['mismatch', 'mismatch'];
    state.version = ['pass', 'mismatch'];
    await expect(orchestrator.checkPreview(ID, live())).rejects.toThrow('does not show commit');
    expect(verifiers()).toBe(2);
    state.checks = ['mismatch'];
    expect((await orchestrator.checkPreview(ID, live()))?.passed).toBe(0);
    expect(verifiers()).toBe(2);
  });

  it('does not count an outage of the sign-in against the change', async () => {
    let outage = 0;
    const steps = [
      { do: 'open', path: '/private' },
      { do: 'see', target: { role: 'button', name: 'Log out' } },
    ];
    const check = { criterion: 'C1', title: 'signed in', signedIn: true, steps };
    const verifier = [JSON.stringify({ checks: [check], unchecked: [] })];
    const browser = new FakeBrowserChecker((run) =>
      run.signIn !== undefined && run.steps.length > 1 && outage++ === 0 ? 'sign-in' : 'pass',
    );
    const { orchestrator } = await waiting({ browser, answers: { verifier } });
    expect((await orchestrator.checkPreview(ID, live()))?.passed).toBe(1);
    expect(outage).toBe(2);
  });

  it('takes the same checks again after the merge, without paying again', async () => {
    const { orchestrator, browser, verifiers } = await waiting();
    await orchestrator.checkPreview(ID, live());
    await recordMerge(spine, folder, ID);
    expect((await orchestrator.run(ID, live())).status).toBe('done');
    expect(verifiers()).toBe(1);
    expect(browser.runs.at(-1)?.origin).toBe('https://test.example.com');
  });

  it('writes new checks for a spec that was sent back and approved anew', async () => {
    const second = '# feat: other change\n';
    const { orchestrator, verifiers } = await waiting();
    await orchestrator.checkPreview(ID, live());
    const old = await head();
    await requestSpecChanges(spine, folder, ID, 'Another way.');
    await orchestrator.run(ID, live());
    const spec = (await read('spec.md')) ?? '';
    await folder.write(ID, 'spec.md', spec.replace(/^# .*\n/, second));
    await approve();
    expect((await orchestrator.run(ID, live())).stage).toBe('merge');
    expect(await head()).not.toBe(old);
    expect(await note()).toContain(`only for the earlier commit ${old.slice(0, 12)}`);
    await orchestrator.checkPreview(ID, live());
    expect(verifiers()).toBe(2);
    expect(await note()).toContain('on this commit');
  });

  it('keeps the result when the host does not take it', async () => {
    const { orchestrator, host } = await waiting();
    host.failNext = 'reportPreview';
    expect((await orchestrator.checkPreview(ID, live()))?.passed).toBe(1);
    expect(lines.join('\n')).toContain('not shown on the pull request');
  });

  it('pays for nothing without a saved account', async () => {
    const none = await waiting({ accounts: new MemoryAccountStore() });
    await expect(none.orchestrator.checkPreview(ID, live())).rejects.toThrow('save-test-account');
    expect(none.verifiers()).toBe(0);
  });

  it('pays for nothing when the account cannot sign in', async () => {
    const browser = new FakeBrowserChecker(({ signIn }) => (signIn ? 'sign-in' : 'pass'));
    const { orchestrator, verifiers } = await waiting({ browser });
    const refused = orchestrator.checkPreview(ID, live());
    await expect(refused).rejects.toThrow('the test account could not sign in');
    await expect(refused).rejects.not.toThrow(/Tr0ub4dor|tester@/);
    expect(verifiers()).toBe(0);
  });

  it('refuses a job that does not wait for its merge', async () => {
    const { orchestrator } = await waiting();
    await recordMerge(spine, folder, ID);
    await expect(orchestrator.checkPreview(ID, live())).rejects.toThrow('no pull request');
  });
});

it('never shows a record of another commit as one of this', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  expect(previewText({ head: a, passed: 2, total: 2, checks: 'x' }, b)).not.toContain('passed');
});
