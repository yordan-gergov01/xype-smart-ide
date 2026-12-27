import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { BrowserChecker, BrowserExplorer, CheckRun } from '#spine/browser-checker.ts';
import type { BrowserStep } from '#spine/browser-checks.ts';
import { ConfigInvalidError, RunnerAbortedError } from '#spine/errors.ts';
import type { CheckScript } from '#spine/testing/fake-browser-checker.ts';
import {
  SAMPLE_ACCOUNT,
  SAMPLE_SIGN_IN,
  sampleSite,
  type SampleSite,
} from '#spine/testing/sample-site.ts';

const open = (path = '/'): BrowserStep => ({ do: 'open', path });
const heading: BrowserStep = { do: 'see', target: { role: 'heading', name: 'Projects' } };

/** Steps on the sample site that end the way each script names; the last step is the one. */
const STEPS: Readonly<Record<Exclude<CheckScript, 'browser'>, readonly BrowserStep[]>> = {
  pass: [
    open(),
    heading,
    { do: 'fill', target: { label: 'Name' }, value: 'one' },
    { do: 'value', target: { label: 'Name' }, value: 'one' },
    { do: 'select', target: { label: 'Kind' }, value: 'Large' },
    { do: 'state', target: { role: 'button', name: 'Delete' }, is: 'disabled' },
    { do: 'state', target: { role: 'button', name: 'Save' }, is: 'enabled' },
    { do: 'click', target: { role: 'checkbox', name: 'Public' } },
    { do: 'state', target: { role: 'checkbox', name: 'Public' }, is: 'checked' },
    { do: 'click', target: { role: 'button', name: 'Save' } },
    { do: 'read', target: { role: 'status' }, text: 'Saved one' },
    { do: 'at', path: '/projects?new=1' },
    { do: 'reload' },
    heading,
    { do: 'gone', target: { text: 'Saved one' } },
  ],
  mismatch: [open(), { do: 'read', target: { role: 'heading' }, text: 'Something else' }],
  'not-found': [open(), { do: 'see', target: { text: 'Nowhere' } }],
  many: [open(), { do: 'click', target: { role: 'button', name: 'Twin' } }],
  password: [open(), { do: 'fill', target: { label: 'Password' }, value: 'x' }],
  'wrong-kind': [open(), { do: 'value', target: { role: 'heading' }, value: '3' }],
  // The other address has the same heading, which must not count.
  away: [open('/away')],
  unreachable: [open()],
  timeout: [open('/slow')],
  'sign-in': [open()],
};

const FAILING = ['wrong-kind', 'mismatch', 'not-found', 'many', 'password', 'away'] as const;

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `BrowserChecker` must have; `make` returns one for the script. */
export function browserCheckerContract(
  name: string,
  make: (script: CheckScript) => BrowserChecker & BrowserExplorer,
): void {
  describe(`${name} (BrowserChecker contract)`, { timeout: 90_000 }, () => {
    let site: SampleSite;
    beforeAll(async () => {
      site = await sampleSite();
    });
    afterAll(() => {
      site.close();
    });
    const run: Run = (script, patch = {}) => ({
      origin: site.origin,
      steps: STEPS[script],
      timeoutMs: 60_000,
      ...patch,
    });

    it('passes when every step holds', async () => {
      const result = await make('pass').run(run('pass'), live());
      expect(result).toMatchObject({ outcome: 'passed', step: null, problem: null });
    });

    it.each(FAILING)('fails at the step that does not hold: %s', async (script) => {
      const result = await make(script).run(run(script), live());
      const step = STEPS[script].length;
      expect(result).toMatchObject({ outcome: 'failed', step, problem: script });
      expect(site.strays()).toBe(0);
    });

    it('says nothing about a page it could not reach', async () => {
      const closed = await sampleSite();
      closed.close();
      const check = run('unreachable', { origin: closed.origin });
      expect(await make('unreachable').run(check, live())).toMatchObject({
        outcome: 'not-checked',
        problem: 'unreachable',
      });
    });

    it('fails a check that runs past its timeout', async () => {
      const check = run('timeout', { timeoutMs: 1000 });
      expect(await make('timeout').run(check, live())).toMatchObject({
        outcome: 'failed',
        problem: 'timeout',
      });
    });

    stops(make, run);
  });
}

type Run = (script: keyof typeof STEPS, patch?: Partial<CheckRun>) => CheckRun;

function stops(make: (script: CheckScript) => BrowserChecker & BrowserExplorer, run: Run): void {
  describe('visits', () => {
    it('tells what the page shows, without queries and what fields hold', async () => {
      const { result, view } = await make('pass').visit(run('pass'), live());
      expect(result.outcome).toBe('passed');
      expect(view).toMatchObject({ path: '/projects', scriptErrors: 0, serverErrors: 0 });
      expect(view?.outline).toContain('heading "Projects"');
      expect(view?.outline).toMatch(/textbox "Name"$/m);
    });

    it('shows the page where a step did not hold, and none of another address', async () => {
      const failed = await make('mismatch').visit(run('mismatch'), live());
      expect(failed.result.problem).toBe('mismatch');
      expect(failed.view?.outline).toContain('heading "Projects"');
      expect((await make('away').visit(run('away'), live())).view).toBeUndefined();
    });
  });

  describe('stops and refusals', () => {
    it('names a sign-in that did not work, and no step', async () => {
      const wrong = { ...SAMPLE_ACCOUNT, password: 'wrong' };
      const result = await make('sign-in').run(
        run('sign-in', { signIn: { ...SAMPLE_SIGN_IN, account: wrong } }),
        live(),
      );
      expect(result).toMatchObject({ outcome: 'failed', step: null, problem: 'sign-in' });
      expect(JSON.stringify(result)).not.toContain('wrong');
    });

    it('stops when aborted', async () => {
      const stop = new AbortController();
      setTimeout(() => {
        stop.abort();
      }, 300).unref();
      const stopped = make('timeout').run(run('timeout'), stop.signal);
      await expect(stopped).rejects.toThrow(RunnerAbortedError);
    });

    it.each([
      'ftp://a.example',
      'https://user@a.example',
      'http://a.example',
      'https://a.example/x',
    ])('refuses the address %s', async (origin) => {
      const refused = make('pass').run(run('pass', { origin }), live());
      await expect(refused).rejects.toThrow(ConfigInvalidError);
    });
  });
}
