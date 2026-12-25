import type { BrowserStep } from '#spine/browser-checks.ts';

/** Why a check did not pass. Fixed words only: nothing the page says is ever repeated. */
export const PROBLEMS = [
  /** No element, or none that can be used, was there in time. */
  'not-found',
  /** More than one element fits the target. */
  'many',
  /** The element or the address is there, but not as expected. */
  'mismatch',
  /** The page went to another address, which is never reachable. */
  'away',
  /** The step would type into a password field. */
  'password',
  /** The whole check took too long. */
  'timeout',
  /** The configured address did not answer, or its certificate is not valid. */
  'unreachable',
  /** The browser or the program that drives it did not work. */
  'browser',
] as const;
export type Problem = (typeof PROBLEMS)[number];

export interface BrowserRun {
  /** The configured address, the only one the browser can reach: an origin. */
  readonly origin: string;
  readonly steps: readonly BrowserStep[];
  readonly timeoutMs: number;
}

/** A check's outcome: metadata only, never text, pictures or addresses of the page. */
export interface BrowserResult {
  /**
   * `passed` only when the program that ran the steps ended with exit code 0 in time;
   * `not-checked` when nothing can be said about the page.
   */
  readonly outcome: 'passed' | 'failed' | 'not-checked';
  /** The step that did not pass, counted from 1. */
  readonly step: number | null;
  readonly problem: Problem | null;
  /** Requests of the page to other addresses; all of them were refused. */
  readonly blocked: number;
  readonly durationMs: number;
}

/** Runs one check in a new browser without any sign-in or history. */
export interface BrowserChecker {
  run(check: BrowserRun, signal: AbortSignal): Promise<BrowserResult>;
}

export const MIN_CHECK_TIMEOUT_MS = 1000;
export const MAX_CHECK_TIMEOUT_MS = 5 * 60 * 1000;
