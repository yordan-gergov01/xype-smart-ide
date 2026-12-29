import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BROWSER } from 'xype-config';

import { REMOVE_ALL } from '#spine/fs-paths.ts';
import {
  PROBLEMS,
  type BrowserChecker,
  type BrowserExplorer,
  type BrowserResult,
  type BrowserRun,
  type BrowserVisit,
  type CheckRun,
  type PageView,
  type Problem,
} from '#spine/browser-checker.ts';
import { BrowserCheckError, RunnerAbortedError } from '#spine/errors.ts';
import { checkedOrigin } from '#spine/factory-config.ts';
import { isRecord } from '#spine/fields.ts';
import { envValue, findProgram, pathDirs, type Env } from '#spine/find-program.ts';
import { allowedEnv, runToEnd, type Ending } from '#spine/run-to-end.ts';

/** The folder of the program that drives the browser; the integrity check watches it. */
export const BROWSER_PROGRAM = fileURLToPath(new URL('./browser/', import.meta.url));
const CHECK = join(BROWSER_PROGRAM, 'check.ts');

const LINUX = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
const MAC = [
  '/Applications/Google Chrome.app/Contents/MacOS',
  '/Applications/Microsoft Edge.app/Contents/MacOS',
];

/**
 * An installed Chromium browser: Edge comes with Windows, elsewhere Chrome or Chromium. So
 * nothing is downloaded, and the browser gets its updates from its own maker.
 */
export function findBrowser(env: Env, platform: NodeJS.Platform): string | undefined {
  if (platform === 'win32') {
    const roots = ['PROGRAMFILES(X86)', 'PROGRAMFILES'].flatMap(
      (name) => envValue(env, name) ?? [],
    );
    const dirs = (path: string): string[] => roots.map((root) => join(root, path, 'Application'));
    return (
      findProgram('msedge.exe', dirs('Microsoft/Edge')) ??
      findProgram('chrome.exe', dirs('Google/Chrome'))
    );
  }
  if (platform === 'darwin') {
    return findProgram('Google Chrome', MAC) ?? findProgram('Microsoft Edge', MAC);
  }
  const found = LINUX.map((name) => findProgram(name, pathDirs(env)));
  return found.find((file) => file !== undefined);
}

export interface PlaywrightCheckerOptions {
  /** The browser, by absolute path. */
  readonly browser: string;
  /** The environment to pick allowed variables from. */
  readonly env: Env;
  /** How long one step may wait for the page. */
  readonly stepMs?: number;
  /**
   * False only for tests in a closed box, where the browser cannot make a sandbox of its own:
   * the box is the sandbox, and the pages are the tests' own.
   */
  readonly sandbox?: boolean;
}

/** The browser's profile goes into the check's own folder, which is removed in every case. */
function checkEnv(env: Env, folder: string): Record<string, string> {
  const kept = Object.entries(allowedEnv(env)).filter(
    ([name]) => !/^(TEMP|TMP|TMPDIR)$/i.test(name),
  );
  return { ...Object.fromEntries(kept), TEMP: folder, TMP: folder, TMPDIR: folder };
}

function checkRun({ timeoutMs, origin }: BrowserRun): void {
  checkedOrigin(origin);
  const whole = Number.isInteger(timeoutMs);
  if (!whole || timeoutMs < BROWSER.minCheckMs || timeoutMs > BROWSER.maxCheckMs) {
    const range = `${String(BROWSER.minCheckMs)} to ${String(BROWSER.maxCheckMs)} ms`;
    throw new BrowserCheckError(`the timeout of a browser check must be from ${range}`);
  }
}

interface Said {
  readonly step: number | null;
  readonly problem: Problem | null;
  readonly blocked: number;
}

const NOTHING: Said = { step: null, problem: 'browser', blocked: 0 };

/** The program's one line, field by field; anything else says nothing. */
function said(log: string): Said {
  let value: unknown;
  try {
    value = JSON.parse(log.trim().split('\n').at(-1) ?? '');
  } catch {
    return NOTHING;
  }
  if (!isRecord(value)) return NOTHING;
  const { step, blocked } = value;
  const count = (number: unknown): number | null =>
    Number.isSafeInteger(number) && (number as number) >= 0 ? (number as number) : null;
  const problem = PROBLEMS.find((known) => known === value.problem) ?? null;
  return { step: count(step), problem, blocked: count(blocked) ?? 0 };
}

/** What the program wrote about the page, field by field; undefined when it wrote nothing. */
async function viewOf(file: string): Promise<PageView | undefined> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { path, title, outline, scriptErrors, serverErrors } = value;
  if (typeof path !== 'string' || typeof title !== 'string' || typeof outline !== 'string') {
    return undefined;
  }
  return {
    path,
    title,
    outline,
    scriptErrors: Number(scriptErrors),
    serverErrors: Number(serverErrors),
  };
}

/** The exit code decides; the program's line only says where and why it did not pass. */
function resultOf({
  exitCode,
  timedOut,
  log,
  durationMs,
}: Ending & { durationMs: number }): BrowserResult {
  if (timedOut)
    return { outcome: 'failed', step: null, problem: 'timeout', blocked: 0, durationMs };
  const { step, problem, blocked } = said(log);
  if (exitCode === 0) return { outcome: 'passed', step: null, problem: null, blocked, durationMs };
  if (exitCode === 1 && problem !== null && problem !== 'browser') {
    return { outcome: 'failed', step, problem, blocked, durationMs };
  }
  const why = problem === 'unreachable' ? problem : 'browser';
  return { outcome: 'not-checked', step, problem: why, blocked, durationMs };
}

/**
 * The real adapter: one Node process per check that drives an installed browser with
 * Playwright, with an allowlisted environment, a timeout, and the end of all it started.
 */
export class PlaywrightChecker implements BrowserChecker, BrowserExplorer {
  readonly #options: PlaywrightCheckerOptions;

  constructor(options: PlaywrightCheckerOptions) {
    if (!isAbsolute(options.browser)) {
      throw new BrowserCheckError('the browser must be given as an absolute path');
    }
    this.#options = options;
  }

  async run(check: CheckRun, signal: AbortSignal): Promise<BrowserResult> {
    return (await this.#go(check, signal, false)).result;
  }

  /** Never signed in: what the page shows goes to an agent. */
  visit({ origin, steps, timeoutMs }: BrowserRun, signal: AbortSignal): Promise<BrowserVisit> {
    return this.#go({ origin, steps, timeoutMs }, signal, true);
  }

  async #go(check: CheckRun, signal: AbortSignal, look: boolean): Promise<BrowserVisit> {
    checkRun(check);
    const { browser, env, stepMs = BROWSER.stepMs, sandbox = true } = this.#options;
    const folder = await mkdtemp(join(tmpdir(), 'xype-check-'));
    try {
      const input = join(folder, 'input.json');
      const page = join(folder, 'page.json');
      const { origin, steps, timeoutMs, signIn, passwordLabel } = check;
      const signedIn = signIn !== undefined;
      await writeFile(
        input,
        JSON.stringify({
          ...{ browser, origin, steps, stepMs, signedIn, passwordLabel },
          ...(look && { look: page }),
          ...(!sandbox && { sandbox }),
        }),
      );
      const program = {
        file: process.execPath,
        args: [CHECK, input],
        cwd: folder,
        env: checkEnv(env, folder),
        ...(signedIn && { input: JSON.stringify(signIn) }),
      };
      const ending = await runToEnd(program, { timeoutMs, graceMs: BROWSER.graceMs }, signal);
      if (ending.aborted) throw new RunnerAbortedError('the browser check was stopped');
      return { result: resultOf(ending), view: look ? await viewOf(page) : undefined };
    } finally {
      await rm(folder, REMOVE_ALL);
    }
  }
}
