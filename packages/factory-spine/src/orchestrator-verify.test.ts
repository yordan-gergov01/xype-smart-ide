import { readdir } from 'node:fs/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Activity, ACTIVITY_FILE, activityLines } from '#spine/activity.ts';
import { BrowserCheckError } from '#spine/errors.ts';
import { finishUnverified } from '#spine/owner-decisions.ts';
import { SAMPLE_CHECKS } from '#spine/testing/fake-agents.ts';
import { FakeBrowserChecker, type CheckScript } from '#spine/testing/fake-browser-checker.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import {
  agentsRun,
  folder,
  lines,
  live,
  spine,
  throughMerge,
  useSampleFactory,
  verifyConfig,
} from '#spine/testing/orchestrator-harness.ts';
import { sampleSite, type SampleSite } from '#spine/testing/sample-site.ts';
import { testChecker } from '#spine/testing/test-browser.ts';

let site: SampleSite;
beforeAll(async () => {
  site = await sampleSite();
});
afterAll(() => {
  site.close();
});
useSampleFactory(() => verifyConfig(site.origin));

const ID = 'issue-5';
const report = async () => (await folder.read(ID, 'verify.md')) ?? '';
const verifierRuns = (parts: { runner: Parameters<typeof agentsRun>[0] }): number =>
  agentsRun(parts.runner).filter((name) => name === 'verifier').length;

/** A browser whose first step alone (the address) answers, and whose checks end as scripted. */
function scripted(...scripts: CheckScript[]) {
  const state = { address: 'pass' as CheckScript, scripts };
  const browser = new FakeBrowserChecker(({ steps }) =>
    steps.length === 1 ? state.address : (state.scripts.shift() ?? 'pass'),
  );
  return { browser, state };
}

// Real git on Windows is slow under a parallel test run.
describe('the verify stage', { timeout: 120_000 }, () => {
  it('checks the merged change in a real browser and ends the job', async () => {
    const browser = testChecker();
    const activity = new Activity(folder, new FakeClock());
    const { orchestrator, trees, agents, job } = await throughMerge({ browser, activity });
    expect([job.stage, job.status]).toEqual(['verify', 'active']);
    const after = await orchestrator.run(ID, live());
    expect([after.stage, after.status]).toEqual(['verify', 'done']);
    expect(after.history.at(-1)?.event).toBe('verify.passed');
    expect(await report()).toMatch(/^RESULT: every criterion passed\n[^]*## C1: passed/);
    const now = activityLines((await folder.read(ID, ACTIVITY_FILE)) ?? '')
      .filter(({ kind }) => kind === 'now')
      .map(({ text }) => text.replace(/ \(.*/, ''));
    const browserAtWork = 'the browser checks the change';
    expect(now).toEqual(['the verify step', browserAtWork, 'verifier works', browserAtWork]);
    expect(agents.inputs.get('verifier')).toEqual([
      ['build.md', 'changed-files.txt', 'changes.diff', 'project-docs.md', 'spec.md'],
    ]);
    expect(await lstatIfAny(trees.place(ID).path)).toBeUndefined();
  });

  it('never lets the agent rewrite failed checks before a person resumed', async () => {
    const { browser, state } = scripted('mismatch');
    const parts = await throughMerge({ browser });
    const failed = await parts.orchestrator.run(ID, live());
    expect([failed.stage, failed.status]).toEqual(['verify', 'needs-human']);
    expect(verifierRuns(parts)).toBe(1);
    expect(await report()).toMatch(/not every criterion is proven[^]*failed at step 2: mismatch/);
    expect(lines.join('\n')).toContain('C1 failed at step 2: mismatch');
    expect(lines.join('\n')).not.toContain('sample check');
    // The same checks fail again, so the agent gets them back with the result.
    state.scripts = ['not-found', 'pass'];
    await spine.decide(ID, { type: 'resume' });
    expect((await parts.orchestrator.run(ID, live())).status).toBe('done');
    expect(parts.agents.inputs.get('verifier')?.[1]).toEqual(
      expect.arrayContaining(['last-result.md', 'previous-checks.json']),
    );
  });

  it('does not take a run that was cut off after its report for a judged one', async () => {
    const { browser } = scripted('mismatch', 'mismatch');
    const parts = await throughMerge({ browser });
    const send = spine.send.bind(spine);
    spine.send = () => Promise.reject(new Error('cut off'));
    await expect(parts.orchestrator.run(ID, live())).rejects.toThrow('cut off');
    spine.send = send;
    expect(await report()).toContain('mismatch');
    expect((await parts.orchestrator.run(ID, live())).status).toBe('needs-human');
    expect(verifierRuns(parts)).toBe(1);
  });

  it('takes its kept checks again without an agent once the deployment is right', async () => {
    const { browser } = scripted('mismatch');
    // Near the size limit of the document, so what the spine keeps must not grow past it.
    const [check] = (JSON.parse(SAMPLE_CHECKS) as { checks: { steps: unknown[] }[] }).checks;
    const steps = [...(check?.steps ?? []), ...Array.from({ length: 28 }, () => check?.steps[1])];
    const checks = Array.from({ length: 16 }, () => ({ ...check, steps }));
    const large = JSON.stringify({ checks, unchecked: [] });
    expect(large.length).toBeGreaterThan(25_000);
    const parts = await throughMerge({ browser, answers: { verifier: [large] } });
    await parts.orchestrator.run(ID, live());
    await spine.decide(ID, { type: 'resume' });
    expect((await parts.orchestrator.run(ID, live())).status).toBe('done');
    expect(verifierRuns(parts)).toBe(1);
  });

  it('pays for nothing while the address or the browser does not answer', async () => {
    const { browser, state } = scripted('unreachable');
    const parts = await throughMerge({ browser });
    for (const problem of ['unreachable', 'browser'] as const) {
      state.address = problem;
      const stopped = parts.orchestrator.run(ID, live());
      await expect(stopped).rejects.toBeInstanceOf(BrowserCheckError);
      expect(await spine.get(ID)).toMatchObject({ stage: 'verify', status: 'active' });
    }
    expect(verifierRuns(parts)).toBe(0);
    // One page that breaks while the address answers is a failed check, not an endless wait.
    state.address = 'pass';
    expect((await parts.orchestrator.run(ID, live())).status).toBe('needs-human');
    expect(await report()).toContain('failed at step 2: unreachable');
  });

  it('counts a criterion without a check as not proven; a person closes the job', async () => {
    const left = { checks: [], unchecked: [{ criterion: 'C1', reason: 'a log file' }] };
    const parts = await throughMerge({ answers: { verifier: [JSON.stringify(left)] } });
    expect((await parts.orchestrator.run(ID, live())).status).toBe('needs-human');
    expect(await report()).toMatch(/## C1: not checked\n\nThe verifier's reason: a log file/);
    // After a person resumed, the verifier may find a way to check it after all.
    await spine.decide(ID, { type: 'resume' });
    expect((await parts.orchestrator.run(ID, live())).status).toBe('needs-human');
    expect(verifierRuns(parts)).toBe(2);
    const closed = await finishUnverified(spine, folder, ID);
    expect([closed.status, closed.history.at(-1)?.event]).toEqual(['done', 'verify.waived']);
  });

  it('asks once more for checks that hold a sign-in value, and runs none of them', async () => {
    const leak = SAMPLE_CHECKS.replace('sample check', `ghp\\u005f${'a'.repeat(36)}`);
    const browser = new FakeBrowserChecker();
    const parts = await throughMerge({ browser, answers: { verifier: [leak, SAMPLE_CHECKS] } });
    expect((await parts.orchestrator.run(ID, live())).status).toBe('done');
    expect(lines.join('\n')).toContain('checks.json holds a GitHub token');
    expect(browser.runs.filter(({ steps }) => steps.length > 1)).toHaveLength(1);
    // The value is kept nowhere and does not go back to the agent.
    expect(parts.agents.inputs.get('verifier')?.[1]).not.toContain('last-answer.md');
    for (const name of await readdir(folder.dir(ID))) {
      if (/verif/.test(name)) expect(await folder.read(ID, name)).not.toMatch(/a{36}/);
    }
  });
});
