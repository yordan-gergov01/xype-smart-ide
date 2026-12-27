import type { ProgramStep } from '#spine/browser-checks.ts';
import type { SignInConfig } from '#spine/factory-config.ts';

/** Why a check did not pass. Fixed words only: nothing the page says is ever repeated. */
export const PROBLEMS = [
  /** No element, or none that can be used, was there in time. */
  'not-found',
  /** More than one element fits the target. */
  'many',
  /** The element or the address is there, but not as expected. */
  'mismatch',
  /** The element is of a kind the step cannot use, such as the value of a heading. */
  'wrong-kind',
  /** The page went to another address, which is never reachable. */
  'away',
  /** The step would type into a password field, or could learn what one holds. */
  'password',
  /** The test account could not sign in, or the page was not the configured one. */
  'sign-in',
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
  readonly steps: readonly ProgramStep[];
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

export interface TestAccount {
  readonly name: string;
  readonly password: string;
}

/** The configured sign-in page and the account that goes in there. */
export interface SignIn extends SignInConfig {
  readonly account: TestAccount;
}

export interface CheckRun extends BrowserRun {
  /** The label of the configured password field, which no step may fill or compare. */
  readonly passwordLabel?: string | undefined;
  /** Signs in before the first step; never named in a result. */
  readonly signIn?: SignIn;
}

/** Runs one check in a new browser without history, signed in only when told to. */
export interface BrowserChecker {
  run(check: CheckRun, signal: AbortSignal): Promise<BrowserResult>;
}

/** What a page looked like after the steps of a visit: text of the page, so data only. */
export interface PageView {
  /** Without the query, which can hold values. */
  readonly path: string;
  readonly title: string;
  /** Roles, names and texts as a screen reader gets them, without what fields hold. */
  readonly outline: string;
  /** Errors no script of the page caught. */
  readonly scriptErrors: number;
  /** Answers of the configured address with a status from 500 on. */
  readonly serverErrors: number;
}

export interface BrowserVisit {
  readonly result: BrowserResult;
  /** Undefined when no page of the configured address was shown. */
  readonly view: PageView | undefined;
}

/** Takes steps like a check and also tells what the page showed at the end or where it stopped. */
export interface BrowserExplorer {
  visit(run: BrowserRun, signal: AbortSignal): Promise<BrowserVisit>;
}

export const MIN_CHECK_TIMEOUT_MS = 1000;
export const MAX_CHECK_TIMEOUT_MS = 5 * 60 * 1000;
