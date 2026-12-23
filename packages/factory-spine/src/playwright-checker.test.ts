import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { BrowserStep } from '#spine/browser-checks.ts';
import { BrowserCheckError } from '#spine/errors.ts';
import { findBrowser, PlaywrightChecker } from '#spine/playwright-checker.ts';
import { browserCheckerContract } from '#spine/testing/browser-checker-contract.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { sampleSite, type SampleSite } from '#spine/testing/sample-site.ts';

const browser = findBrowser(process.env, process.platform);
const checker = (stepMs = 2000): PlaywrightChecker =>
  new PlaywrightChecker({ browser: browser ?? '/no-browser', env: process.env, stepMs });
const live = (): AbortSignal => new AbortController().signal;

browserCheckerContract('FakeBrowserChecker', (script) => new FakeBrowserChecker(script));
// Never skipped: a machine or CI image without a browser must show it.
browserCheckerContract('PlaywrightChecker', (script) =>
  // A slow page needs the check's own timeout to end it, not the step's.
  checker(script === 'timeout' ? 60_000 : 2000),
);

describe('PlaywrightChecker', { timeout: 90_000 }, () => {
  let site: SampleSite;
  beforeAll(async () => {
    site = await sampleSite();
  });
  afterAll(() => {
    site.close();
  });
  const run = (steps: readonly BrowserStep[]) => ({
    origin: site.origin,
    steps,
    timeoutMs: 60_000,
  });

  it('lets a page reach no other address in any way', async () => {
    const steps: readonly BrowserStep[] = [
      { do: 'open', path: '/leaks' },
      { do: 'read', target: { role: 'status' }, text: 'Tried' },
    ];
    const result = await checker(20_000).run(run(steps), live());
    expect(result).toMatchObject({ outcome: 'passed' });
    expect(result.blocked).toBeGreaterThan(3);
    expect(site.strays()).toBe(0);
  });

  it('never fills a password field through its label, nor one shown in clear text', async () => {
    const fill = (text: string): readonly BrowserStep[] => [
      { do: 'open', path: '/' },
      { do: 'fill', target: { text }, value: 'x' },
    ];
    const label = await checker().run(run(fill('Password')), live());
    expect(label).toMatchObject({ outcome: 'failed', step: 2, problem: 'mismatch' });
    const shown: BrowserStep = { do: 'fill', target: { label: 'Shown' }, value: 'x' };
    const clear = await checker().run(run([{ do: 'open', path: '/' }, shown]), live());
    expect(clear).toMatchObject({ outcome: 'failed', step: 2, problem: 'password' });
  });

  it('takes the answer of a gateway for no answer, and leaves no browser profile', async () => {
    const left = async () =>
      (await readdir(tmpdir())).filter((name) => /^(playwright_|xype-check-)/.test(name)).length;
    const before = await left();
    const down = await checker().run(run([{ do: 'open', path: '/down' }]), live());
    expect(down).toMatchObject({ outcome: 'not-checked', step: 1, problem: 'unreachable' });
    const slow = { ...run([{ do: 'open', path: '/slow' }]), timeoutMs: 4000 };
    expect(await checker(60_000).run(slow, live())).toMatchObject({ problem: 'timeout' });
    expect(await left()).toBe(before);
  });

  it('checks nothing when the browser does not start', async () => {
    const broken = new PlaywrightChecker({ browser: process.execPath, env: process.env });
    const result = await broken.run(run([{ do: 'open', path: '/' }]), live());
    expect(result).toMatchObject({ outcome: 'not-checked', step: null, problem: 'browser' });
  });

  it('needs an absolute browser path and a sane timeout', async () => {
    expect(() => new PlaywrightChecker({ browser: 'chrome', env: {} })).toThrow(BrowserCheckError);
    const check = { ...run([{ do: 'open', path: '/' }]), timeoutMs: 0 };
    await expect(checker().run(check, live())).rejects.toThrow(BrowserCheckError);
  });
});
