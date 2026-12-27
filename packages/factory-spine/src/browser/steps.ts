import { setTimeout as sleep } from 'node:timers/promises';

import type { Locator, Page, Response } from 'playwright-core';

import type { Problem, SignIn } from '#spine/browser-checker.ts';
import type { BrowserStep, ProgramStep, Target } from '#spine/browser-checks.ts';
import { PasswordGuard } from '#spine/browser/password-guard.ts';

/** A step that did not pass, with the fixed word the report shows. */
export class StepProblem extends Error {
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem);
    this.problem = problem;
  }
}

const POLL_MS = 100;
/** For a field that can be used now; waiting longer would give the page time to change. */
const TYPE_MS = 500;
const HOLDS_VALUE = 'input, textarea, select';
const FIELD = 'input, textarea, [contenteditable]';
/** Where the test account's password may go: only what hides it. */
const HIDDEN = 'input[type=password i]';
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
  readonly #passwords: PasswordGuard;
  #away = false;
  #crashed = false;

  constructor(page: Page, origin: string, stepMs: number, passwordLabel?: string) {
    this.#page = page;
    this.#origin = origin;
    this.#stepMs = stepMs;
    this.#passwords = new PasswordGuard(page, passwordLabel);
    page.on('crash', () => {
      this.#crashed = true;
    });
    page.on('request', (request) => {
      if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
      this.#away = new URL(request.url()).origin !== origin;
    });
  }

  /** Does the step, or throws the `StepProblem` that says why it did not pass. */
  async take(step: ProgramStep): Promise<void> {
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

  /**
   * Signs the test account in on the configured page. The names and the password come from the
   * person's own settings, never from an agent; anything unexpected ends without typing.
   */
  async signIn(at: SignIn): Promise<void> {
    const exact = { exact: true };
    const page = this.#page;
    const done = page.getByText(at.done, exact).first();
    try {
      await this.#load(() => page.goto(new URL(at.path, this.#origin).href));
      const password = page.getByLabel(at.password, exact).and(page.locator(HIDDEN));
      await password.waitFor();
      if (await done.isVisible()) throw new StepProblem('sign-in');
      this.#expectAt(at.path);
      await page.getByLabel(at.user, exact).fill(at.account.name);
      // One element from here on: a page that changes meanwhile gets no second one to fill.
      const field = await password.elementHandle();
      this.#expectAt(at.path);
      await field.fill(at.account.password, { timeout: TYPE_MS });
      await page.getByRole('button', { name: at.button, ...exact }).click();
      await done.waitFor();
      // A step that opens the same page at another `#` would otherwise find the form filled in.
      await page.goto('about:blank');
    } catch (error) {
      if (this.#crashed || page.isClosed()) throw new StepProblem('browser');
      // A sign-in page that leads to another host is there, but not one the checks can use.
      const missing = error instanceof StepProblem && error.problem === 'unreachable';
      if (missing && !this.#away) throw error;
      throw new StepProblem('sign-in');
    }
  }

  #expectAt(path: string): void {
    const { origin, pathname } = new URL(this.#page.url());
    if (this.#away || origin !== this.#origin || pathname !== path)
      throw new StepProblem('sign-in');
  }

  async #take(step: ProgramStep): Promise<void> {
    switch (step.do) {
      case 'open':
        return this.#load(() => this.#page.goto(new URL(step.path, this.#origin).href));
      case 'reload':
        return this.#load(() => this.#page.reload());
      case 'press':
        await this.#until(async () => (await this.#passwords.remember()) !== undefined);
        return this.#page.keyboard.press(step.key);
      case 'at':
        return this.#until(() => Promise.resolve(this.#path() === step.path));
      case 'shows-only':
        return this.#until(
          async () => plain(await this.#page.locator('body').innerText()) === step.text,
        );
      default:
        return this.#element(step, find(this.#page, step.target));
    }
  }

  /**
   * Notes the password fields, and refuses a target whose name could be made from one, whether
   * it fits or not. Names the page's document, or is undefined when the page went on.
   */
  async #guard({ target }: { readonly target: Target }): Promise<string | undefined> {
    const document = await this.#passwords.remember();
    if (document === undefined || !('role' in target) || target.name === undefined) return document;
    const held = await this.#passwords.namesHoldPassword(target.role);
    if (held === true) throw new StepProblem('password');
    return held === false ? document : undefined;
  }

  /**
   * One guarded look at the page. What it says, an error too, counts only when the same
   * document passed the guard before and after: a page that went on in between would
   * otherwise tell a right guess from a wrong one.
   */
  async #looked(step: { readonly target: Target }, look: () => Promise<boolean>): Promise<boolean> {
    const document = await this.#guard(step);
    if (document === undefined) return false;
    const seen = await look().then(
      (holds) => () => holds,
      (error: unknown) => () => {
        throw error;
      },
    );
    return (await this.#guard(step)) === document && seen();
  }

  async #element(step: Extract<BrowserStep, { target: Target }>, at: Locator): Promise<void> {
    if (step.do === 'gone') {
      const gone = async () => (await at.filter({ visible: true }).count()) === 0;
      return this.#until(() => this.#looked(step, gone));
    }
    await this.#until(() => this.#looked(step, () => at.isVisible()), 'not-found');
    return this.#use(step, at);
  }

  /** The step on an element that is there. */
  async #use(
    step: Exclude<Extract<BrowserStep, { target: Target }>, { do: 'gone' }>,
    at: Locator,
  ): Promise<void> {
    switch (step.do) {
      case 'click':
        return at.click();
      case 'fill':
        await this.#expectField(at);
        return at.fill(step.value);
      case 'select':
        await at.selectOption({ label: step.value });
        return;
      case 'see':
        return;
      case 'read':
        return this.#until(() =>
          this.#looked(step, async () => plain(await at.innerText()).includes(plain(step.text))),
        );
      case 'value':
        return this.#until(() => this.#looked(step, () => this.#holds(at, step.value)));
      case 'state':
        return this.#until(() => this.#looked(step, () => this.#is(at, step.is)));
    }
  }

  /** Compares first and then refuses, so that nothing can change in between. */
  async #holds(at: Locator, value: string): Promise<boolean> {
    const same = (await at.inputValue()) === value;
    // Pass or fail would tell the agent about a password, guess by guess.
    await this.#refusePassword(at);
    // A label would lead to its field, also to one for a password.
    if ((await at.and(this.#page.locator(HOLDS_VALUE)).count()) === 0) {
      throw new StepProblem('wrong-kind');
    }
    return same;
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
   * to; and never one for a password: only the program itself signs in (ADR-0056).
   */
  async #expectField(at: Locator): Promise<void> {
    await this.#refusePassword(at);
    if ((await at.and(this.#page.locator(FIELD)).count()) === 0) throw new StepProblem('mismatch');
  }

  async #refusePassword(at: Locator): Promise<void> {
    if (await this.#passwords.isPassword(at)) throw new StepProblem('password');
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
  async #until(holds: () => Promise<boolean>, otherwise: Problem = 'mismatch'): Promise<void> {
    const end = Date.now() + this.#stepMs;
    const held = (): Promise<boolean> =>
      holds().catch((error: unknown) => {
        // The element was found before; the page only stopped answering about it.
        throw wordFor(error) === 'not-found' ? new StepProblem('mismatch') : error;
      });
    while (!(await held())) {
      if (Date.now() >= end) throw new StepProblem(otherwise);
      await sleep(POLL_MS);
    }
  }
}
