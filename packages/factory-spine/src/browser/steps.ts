import { setTimeout as sleep } from 'node:timers/promises';

import type { Locator, Page, Response } from 'playwright-core';

import type { Problem } from '#spine/browser-checker.ts';
import type { BrowserStep, Target } from '#spine/browser-checks.ts';

/** A step that did not pass, with the fixed word the report shows. */
export class StepProblem extends Error {
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem);
    this.problem = problem;
  }
}

const POLL_MS = 100;
const FIELD = 'input, textarea, [contenteditable]';
/** Also one that a page shows in clear text. */
const PASSWORD = 'input[type=password i], input[autocomplete*=password i]';
/** Text as a person sees it: runs of white space count as one space. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

function find(page: Page, target: Target): Locator {
  const exact = { exact: true };
  if ('role' in target) {
    const role = target.role as Parameters<Page['getByRole']>[0];
    return page.getByRole(role, target.name === undefined ? {} : { name: target.name, ...exact });
  }
  if ('label' in target) return page.getByLabel(target.label, exact);
  if ('text' in target) return page.getByText(target.text, exact);
  if ('placeholder' in target) return page.getByPlaceholder(target.placeholder, exact);
  return page.getByTestId(target.testId);
}

function wordFor(error: unknown): Problem {
  if (!(error instanceof Error)) return 'browser';
  if (/strict mode violation/.test(error.message)) return 'many';
  return error.name === 'TimeoutError' ? 'not-found' : 'wrong-kind';
}

/** Drives one page through the steps of a check. */
export class StepDriver {
  readonly #page: Page;
  readonly #origin: string;
  readonly #stepMs: number;
  #away = false;
  #crashed = false;

  constructor(page: Page, origin: string, stepMs: number) {
    this.#page = page;
    this.#origin = origin;
    this.#stepMs = stepMs;
    page.on('crash', () => {
      this.#crashed = true;
    });
    page.on('request', (request) => {
      if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
      this.#away = new URL(request.url()).origin !== origin;
    });
  }

  /** Does the step, or throws the `StepProblem` that says why it did not pass. */
  async take(step: BrowserStep): Promise<void> {
    try {
      await this.#take(step);
    } catch (error) {
      if (this.#crashed || this.#page.isClosed()) throw new StepProblem('browser');
      if (this.#away) throw new StepProblem('away');
      if (error instanceof StepProblem) throw error;
      throw new StepProblem(wordFor(error));
    }
    // What stands on another address, or on the browser's own error page, proves nothing.
    if (this.#away || new URL(this.#page.url()).origin !== this.#origin) {
      throw new StepProblem('away');
    }
  }

  async #take(step: BrowserStep): Promise<void> {
    switch (step.do) {
      case 'open':
        return this.#load(() => this.#page.goto(new URL(step.path, this.#origin).href));
      case 'reload':
        return this.#load(() => this.#page.reload());
      case 'press':
        return this.#page.keyboard.press(step.key);
      case 'at':
        return this.#until(() => Promise.resolve(this.#path() === step.path));
      default:
        return this.#element(step, find(this.#page, step.target));
    }
  }

  async #element(step: Extract<BrowserStep, { target: Target }>, at: Locator): Promise<void> {
    switch (step.do) {
      case 'click':
        return at.click();
      case 'fill':
        await this.#expectField(at);
        return at.fill(step.value);
      case 'select':
        await at.selectOption({ label: step.value });
        return;
      case 'gone':
        return this.#until(async () => (await at.filter({ visible: true }).count()) === 0);
      case 'see':
        return at.waitFor();
      case 'read':
        await at.waitFor();
        return this.#until(async () => plain(await at.innerText()).includes(plain(step.text)));
      case 'value':
        await at.waitFor();
        return this.#until(async () => (await at.inputValue()) === step.value);
      case 'state':
        await at.waitFor();
        return this.#until(() => this.#is(at, step.is));
    }
  }

  async #load(go: () => Promise<Response | null>): Promise<void> {
    let answer: Response | null;
    try {
      answer = await go();
    } catch {
      throw new StepProblem('unreachable');
    }
    // A gateway's own answer: the project behind it does not run (yet).
    if (answer !== null && [502, 503, 504].includes(answer.status())) {
      throw new StepProblem('unreachable');
    }
  }

  /**
   * The match itself must be a field, since filling a label would fill the field it belongs
   * to; and never one for a password: pages behind a sign-in are out of reach on purpose
   * (ADR-0052).
   */
  async #expectField(at: Locator): Promise<void> {
    await at.waitFor();
    if ((await at.and(this.#page.locator(PASSWORD)).count()) > 0) throw new StepProblem('password');
    if ((await at.and(this.#page.locator(FIELD)).count()) === 0) throw new StepProblem('mismatch');
  }

  #path(): string {
    const { pathname, search, hash } = new URL(this.#page.url());
    return `${pathname}${search}${hash}`;
  }

  #is(at: Locator, state: Extract<BrowserStep, { do: 'state' }>['is']): Promise<boolean> {
    if (state === 'enabled') return at.isEnabled();
    if (state === 'disabled') return at.isDisabled();
    if (state === 'checked') return at.isChecked();
    return at.isChecked().then((checked) => !checked);
  }

  /** Waits until `holds` is true; the page may still be loading its data. */
  async #until(holds: () => Promise<boolean>): Promise<void> {
    const end = Date.now() + this.#stepMs;
    while (!(await holds())) {
      if (Date.now() >= end) throw new StepProblem('mismatch');
      await sleep(POLL_MS);
    }
  }
}
