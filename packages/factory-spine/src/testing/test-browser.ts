import { findBrowser, PlaywrightChecker } from '#spine/playwright-checker.ts';

/** The checker with this machine's browser; in a closed box the box is its sandbox (ADR-0058). */
export const testChecker = (stepMs = 5000): PlaywrightChecker =>
  new PlaywrightChecker({
    browser: findBrowser(process.env, process.platform) ?? '/no-browser',
    env: process.env,
    stepMs,
    sandbox: process.env.XYPE_BOX === undefined,
  });
