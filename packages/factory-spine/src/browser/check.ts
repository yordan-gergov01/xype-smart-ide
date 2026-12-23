// Runs the steps of one browser check in a new headless browser that can reach one address
// (playwright-checker.ts starts it). Usage: node check.ts <input.json>. The exit code is the
// verdict: 0 every step passed, 1 a step did not, 2 nothing can be said about the page. One
// line on stdout names the step and the problem in fixed words, never what the page holds.
import { readFile } from 'node:fs/promises';

import { chromium, type Browser } from 'playwright-core';

import type { Problem } from '#spine/browser-checker.ts';
import type { BrowserStep } from '#spine/browser-checks.ts';
import { openOnlyOriginProxy } from '#spine/browser/only-origin-proxy.ts';
import { StepDriver, StepProblem } from '#spine/browser/steps.ts';

export interface CheckInput {
  /** The browser's absolute path. */
  readonly browser: string;
  readonly origin: string;
  readonly steps: readonly BrowserStep[];
  readonly stepMs: number;
}

const ARGS = [
  // No name is ever looked up outside the proxy, and no media connection goes around it.
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-quic',
];

function launch(browser: string, server: string): Promise<Browser> {
  return chromium.launch({
    executablePath: browser,
    headless: true,
    chromiumSandbox: true,
    // Browsers go around a proxy for this machine's own addresses unless told otherwise.
    proxy: { server, bypass: '<-loopback>' },
    args: ARGS,
  });
}

async function check({ browser: path, origin, steps, stepMs }: CheckInput): Promise<number> {
  let [blocked, at] = [0, 0];
  const say = (problem: Problem | null): void => {
    const step = problem === null || problem === 'browser' ? null : at;
    process.stdout.write(`${JSON.stringify({ step, problem, blocked })}\n`);
  };
  const proxy = await openOnlyOriginProxy(origin);
  let browser: Browser | undefined;
  try {
    browser = await launch(path, proxy.server);
    const context = await browser.newContext({ acceptDownloads: false });
    context.setDefaultTimeout(stepMs);
    context.on('request', (request) => {
      const { protocol, origin: to } = new URL(request.url());
      if (/^https?:$/.test(protocol) && to !== origin) blocked += 1;
    });
    const page = await context.newPage();
    const driver = new StepDriver(page, origin, stepMs);
    for (const step of steps) {
      at += 1;
      await driver.take(step);
    }
    say(null);
    return 0;
  } catch (error) {
    const problem = error instanceof StepProblem ? error.problem : 'browser';
    say(problem);
    return problem === 'browser' || problem === 'unreachable' ? 2 : 1;
  } finally {
    await browser?.close().catch(() => undefined);
    proxy.close();
  }
}

process.exitCode = await check(
  JSON.parse(await readFile(process.argv[2] ?? '', 'utf8')) as CheckInput,
);
