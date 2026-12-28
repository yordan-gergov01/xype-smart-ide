import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BrowserRun } from '#spine/browser-checker.ts';
import type { BrowserStep } from '#spine/browser-checks.ts';
import { BrowserCheckError } from '#spine/errors.ts';
import { findBrowser, PlaywrightChecker } from '#spine/playwright-checker.ts';
import { browserCheckerContract } from '#spine/testing/browser-checker-contract.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { cleanOutline } from '#spine/browser/look.ts';
import {
  SAMPLE_ACCOUNT,
  SAMPLE_SIGN_IN,
  sampleSite,
  type SampleSite,
} from '#spine/testing/sample-site.ts';

const browser = findBrowser(process.env, process.platform);
const checker = (stepMs = 5000): PlaywrightChecker =>
  new PlaywrightChecker({ browser: browser ?? '/no-browser', env: process.env, stepMs });
const live = (): AbortSignal => new AbortController().signal;

browserCheckerContract('FakeBrowserChecker', (script) => new FakeBrowserChecker(script));
// Never skipped: a machine or CI image without a browser must show it.
browserCheckerContract('PlaywrightChecker', (script) =>
  // A slow page needs the check's own timeout to end it, not the step's.
  checker(script === 'timeout' ? 60_000 : 5000),
);

describe('the outline of a page', () => {
  it('drops what stands in or below a field, also when the page put it back', () => {
    const outline = [
      '- textbox "Name": Private',
      '- textbox "Mail":',
      '  - /placeholder: hint',
      '  - text: Private',
      '- \'textbox "Card # 1"\': Private',
      '- combobox "Plan":',
      '  - option "Free" [selected]',
      '- heading "Projects" [level=1]',
    ];
    expect(cleanOutline(outline.join('\n'), 'https://a.example/').split('\n')).toEqual([
      '- textbox "Name"',
      '- textbox "Mail"',
      '  - /placeholder: hint',
      '- \'textbox "Card # 1"\'',
      '- combobox "Plan"',
      '  - option "Free"',
      '- heading "Projects" [level=1]',
    ]);
  });
});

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

  /** One browser after the other: two at once can be too slow on a busy machine. */
  async function forGuesses(steps: (guess: string) => readonly BrowserStep[]) {
    const right = await checker().run(run(steps('guess-me')), live());
    return [right, await checker().run(run(steps('wrong')), live())];
  }

  it.each([
    ['row', 'Secret ', 'gone'],
    ['cell', '', 'see'],
    ['checkbox', 'Keep ', 'see'],
    ['button', 'Named ', 'see'],
    ['tab', 'Named ', 'see'],
  ] as const)('tells nothing of a password through the name of a %s', async (role, before, act) => {
    const results = await forGuesses((guess) => [
      { do: 'open', path: '/secrets' },
      { do: act, target: { role, name: `${before}${guess}` } },
    ]);
    const same = { outcome: 'failed', step: 2, problem: 'password' };
    expect(results).toMatchObject([same, same]);
  });

  it('ends alike for every guess when the page goes on while a step waits', async () => {
    const results = await forGuesses((guess) => [
      { do: 'open', path: '/saving' },
      { do: 'click', target: { text: 'Save' } },
      { do: 'see', target: { role: 'row', name: `Secret ${guess}` } },
    ]);
    const same = { outcome: 'failed', step: 3, problem: 'password' };
    expect(results).toMatchObject([same, same]);
  });

  it('knows a password field again when the page puts another in its place', async () => {
    const steps: readonly BrowserStep[] = [
      { do: 'open', path: '/secrets' },
      { do: 'click', target: { text: 'Swap' } },
      { do: 'value', target: { label: 'Code' }, value: 'guess-me' },
    ];
    const result = await checker().run(run(steps), live());
    expect(result).toMatchObject({ outcome: 'failed', step: 3, problem: 'password' });
  });

  it('names the buttons of a sign-in page, also next to one that shows the password', async () => {
    const steps: readonly BrowserStep[] = [
      { do: 'open', path: '/eye' },
      { do: 'see', target: { role: 'button', name: 'Sign in' } },
    ];
    expect(await checker().run(run(steps), live())).toMatchObject({ outcome: 'passed' });
  });

  it('still finds a password field, and what stands apart from one, by name', async () => {
    const steps: readonly BrowserStep[] = [
      { do: 'open', path: '/secrets' },
      { do: 'see', target: { role: 'textbox', name: 'Password' } },
      { do: 'see', target: { role: 'heading', name: 'Account' } },
    ];
    expect(await checker().run(run(steps), live())).toMatchObject({ outcome: 'passed' });
  });

  it('takes a field for one of a password also after the page shows what it holds', async () => {
    const pin = { label: 'Password' };
    const uses: readonly BrowserStep[] = [
      { do: 'value', target: pin, value: 'guess-me' },
      { do: 'fill', target: pin, value: 'x' },
    ];
    for (const use of uses) {
      const steps: readonly BrowserStep[] = [
        { do: 'open', path: '/secrets' },
        { do: 'click', target: { text: 'Show' } },
        use,
      ];
      const result = await checker().run(run(steps), live());
      expect(result).toMatchObject({ outcome: 'failed', step: 3, problem: 'password' });
    }
  });

  it('knows the configured password field also when it never hides what is typed', async () => {
    const fill: BrowserStep = { do: 'fill', target: { label: 'Password' }, value: 'x' };
    const steps = run([{ do: 'open', path: '/shown' }, fill]);
    const result = await checker().run({ ...steps, passwordLabel: 'Password' }, live());
    expect(result).toMatchObject({ outcome: 'failed', step: 2, problem: 'password' });
  });

  it('leaves nothing of the filled-in sign-in page to the steps after it', async () => {
    const steps: readonly BrowserStep[] = [
      { do: 'open', path: '/stay#again' },
      { do: 'value', target: { label: 'Email' }, value: '' },
    ];
    const signIn = { ...SAMPLE_SIGN_IN, path: '/stay', account: SAMPLE_ACCOUNT };
    const result = await checker().run({ ...run(steps), signIn }, live());
    expect(result).toMatchObject({ outcome: 'passed' });
  });

  it('does not call an element missing that it found, when the page then stops answering', async () => {
    const read: BrowserStep = { do: 'read', target: { role: 'heading' }, text: 'Something else' };
    const result = await checker(4000).run(run([{ do: 'open', path: '/busy' }, read]), live());
    expect(result).toMatchObject({ outcome: 'failed', step: 2, problem: 'mismatch' });
  });

  it('takes the answer of a gateway for no answer, and leaves no browser profile', async () => {
    // A folder of its own: other test files start browsers at the same time.
    const own = await mkdtemp(join(tmpdir(), 'xype-left-'));
    for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, own);
    onTestFinished(async () => {
      vi.unstubAllEnvs();
      await rm(own, { recursive: true, force: true });
    });
    expect(tmpdir()).toBe(own);
    const down = await checker().run(run([{ do: 'open', path: '/down' }]), live());
    expect(down).toMatchObject({ outcome: 'not-checked', step: 1, problem: 'unreachable' });
    const slow = { ...run([{ do: 'open', path: '/slow' }]), timeoutMs: 4000 };
    expect(await checker(60_000).run(slow, live())).toMatchObject({ problem: 'timeout' });
    const left = (await readdir(own)).filter((name) => /^(playwright_|xype-check-)/.test(name));
    expect(left).toEqual([]);
  });

  it('shows a page without what its fields hold and without link targets', async () => {
    const { view } = await checker().visit(run([{ do: 'open', path: '/orders' }]), live());
    const outline = view?.outline ?? '';
    for (const kept of ['textbox "Mail"', '/placeholder: you@a.example', 'option "Free"']) {
      expect(outline).toContain(kept);
    }
    expect(outline).toContain('Card # 1: main');
    expect(outline).toContain('- /url: /reset');
    expect(outline).toContain('- /url: <other address>');
    // "Private Plan" is a choice of the list; which one is chosen does not show.
    expect(outline.replace('option "Private Plan"', '')).not.toMatch(/Private|selected|token|773/);
  });

  it('shows nothing of a page that fills a field again', async () => {
    const { result, view } = await checker().visit(
      run([{ do: 'open', path: '/refilled' }]),
      live(),
    );
    expect(result).toMatchObject({ outcome: 'passed' });
    expect(view).toBeUndefined();
  });

  it('signs the test account in, and leaves its password in no result and no file', async () => {
    const steps: readonly BrowserStep[] = [
      { do: 'open', path: '/private' },
      { do: 'see', target: { role: 'heading', name: 'Private' } },
    ];
    const signIn = { ...SAMPLE_SIGN_IN, account: SAMPLE_ACCOUNT };
    const result = await checker().run({ ...run(steps), signIn }, live());
    expect(result).toMatchObject({ outcome: 'passed' });
    expect(JSON.stringify(result)).not.toContain('Tr0ub4dor');
    // Without it the same steps do not hold, and a visit never signs in.
    expect(await checker().run(run(steps), live())).toMatchObject({ problem: 'not-found' });
    const visit = await checker().visit({ ...run(steps), signIn } as BrowserRun, live());
    expect(visit.result).toMatchObject({ problem: 'not-found' });
  });

  it('compares no password for an agent, and sees whether a page shows one text only', async () => {
    const guess: readonly BrowserStep[] = [
      { do: 'open', path: '/login' },
      { do: 'value', target: { label: 'Password' }, value: '' },
    ];
    expect(await checker().run(run(guess), live())).toMatchObject({ step: 2, problem: 'password' });
    // Nor through the label, which the browser would follow to its field.
    const throughLabel: readonly BrowserStep[] = [
      { do: 'open', path: '/orders' },
      { do: 'value', target: { text: 'Secret' }, value: 'Private Password' },
    ];
    const label = await checker().run(run(throughLabel), live());
    expect(label).toMatchObject({ outcome: 'failed', step: 2, problem: 'wrong-kind' });
    site.version = 'a'.repeat(40);
    const shows = (text: string) =>
      checker(1500).run(
        {
          ...run([{ do: 'open', path: '/version.txt' }]),
          steps: [
            { do: 'open', path: '/version.txt' },
            { do: 'shows-only', text },
          ],
        },
        live(),
      );
    expect(await shows(site.version)).toMatchObject({ outcome: 'passed' });
    site.version = `${'a'.repeat(40)} next: ${'b'.repeat(40)}`;
    expect(await shows('b'.repeat(40))).toMatchObject({ problem: 'mismatch' });
  });

  it('types nothing on another page than the configured one, nor into a field that shows it', async () => {
    const before = site.typed();
    const steps: readonly BrowserStep[] = [{ do: 'open', path: '/' }];
    for (const path of ['/moved', '/away', '/shown', '/orders']) {
      const signIn = { ...SAMPLE_SIGN_IN, path, account: SAMPLE_ACCOUNT };
      const result = await checker(1500).run({ ...run(steps), signIn }, live());
      expect(result, path).toMatchObject({ outcome: 'failed', step: null, problem: 'sign-in' });
    }
    expect(site.typed()).toBe(before);
    expect(site.strays()).toBe(0);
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
