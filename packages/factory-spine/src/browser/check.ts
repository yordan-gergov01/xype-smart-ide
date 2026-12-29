// Runs the steps of one browser check in a new headless browser that can reach one address
// (playwright-checker.ts starts it). Usage: node check.ts <input.json>. The exit code is the
// verdict: 0 every step passed, 1 a step did not, 2 nothing can be said about the page. One
// line on stdout names the step and the problem in fixed words, never what the page holds. Only
// a visit of the explorer also gets a file with what the page showed.
import { readFile, writeFile } from 'node:fs/promises';
import { text } from 'node:stream/consumers';

import { chromium, type Browser } from 'playwright-core';

import type { Problem, SignIn } from '#spine/browser-checker.ts';
import type { ProgramStep } from '#spine/browser-checks.ts';
import { openOnlyOriginProxy } from '#spine/browser/only-origin-proxy.ts';
import { PageWatch } from '#spine/browser/look.ts';
import { StepDriver, StepProblem } from '#spine/browser/steps.ts';

export interface CheckInput {
  /** The browser's absolute path. */
  readonly browser: string;
  readonly origin: string;
  readonly steps: readonly ProgramStep[];
  readonly stepMs: number;
  /** The account to sign in with first stands on standard input: never in this file. */
  readonly signedIn?: boolean;
  /** The label of the configured password field, when there is one. */
  readonly passwordLabel?: string;
  /** Where to write what the page showed; without it the program tells nothing of the page. */
  readonly look?: string;
  /** False only in tests that run in a closed box. */
  readonly sandbox?: boolean;
}

const ARGS = [
  // No name is ever looked up outside the proxy, and no media connection goes around it.
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-quic',
];

function launch(browser: string, server: string, sandbox: boolean): Promise<Browser> {
  return chromium.launch({
    executablePath: browser,
    headless: true,
    chromiumSandbox: sandbox,
    // Browsers go around a proxy for this machine's own addresses unless told otherwise.
    proxy: { server, bypass: '<-loopback>' },
    args: ARGS,
  });
}

async function check(input: CheckInput, signIn?: SignIn): Promise<number> {
  const { browser: path, origin, steps, stepMs, look, passwordLabel, sandbox = true } = input;
  let [blocked, at] = [0, 0];
  const end = (problem: Problem | null): number => {
    const step = problem === null || problem === 'browser' || at === 0 ? null : at;
    process.stdout.write(`${JSON.stringify({ step, problem, blocked })}\n`);
    if (problem === null) return 0;
    return problem === 'browser' || problem === 'unreachable' ? 2 : 1;
  };
  const proxy = await openOnlyOriginProxy(origin);
  let browser: Browser | undefined;
  try {
    browser = await launch(path, proxy.server, sandbox);
    const context = await browser.newContext({ acceptDownloads: false });
    context.setDefaultTimeout(stepMs);
    context.on('request', (request) => {
      const { protocol, origin: to } = new URL(request.url());
      if (/^https?:$/.test(protocol) && to !== origin) blocked += 1;
    });
    const page = await context.newPage();
    const watch = new PageWatch(page, origin);
    const driver = new StepDriver(page, origin, stepMs, passwordLabel);
    let problem: Problem | null = null;
    try {
      if (signIn !== undefined) await driver.signIn(signIn);
      for (const step of steps) {
        at += 1;
        await driver.take(step);
      }
    } catch (error) {
      problem = error instanceof StepProblem ? error.problem : 'browser';
    }
    if (look !== undefined) {
      const view = await watch.view().catch(() => undefined);
      if (view !== undefined) await writeFile(look, JSON.stringify(view), { flag: 'wx' });
    }
    return end(problem);
  } catch {
    return end('browser');
  } finally {
    await browser?.close().catch(() => undefined);
    proxy.close();
  }
}

const input = JSON.parse(await readFile(process.argv[2] ?? '', 'utf8')) as CheckInput;
process.exitCode = await check(
  input,
  input.signedIn === true ? (JSON.parse(await text(process.stdin)) as SignIn) : undefined,
);
