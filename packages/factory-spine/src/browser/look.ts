import type { Page } from 'playwright-core';

import type { PageView } from '#spine/browser-checker.ts';

const SETTLE_MS = 3000;
/** Far beyond what an agent gets, which is cut only after the check for sign-in values. */
const MAX_RAW = 200_000;
const MAX_PATH = 300;

/**
 * Empties every field in the page before anyone looks at it, since a deployment may fill in
 * personal data or a password, and names of elements around a field are made from its value
 * too, some of them from its attributes. The browser is thrown away after the visit. No events,
 * so the page is not told. Returns how many fields held something.
 */
const EMPTY_FIELDS = `(() => {
  let held = 0;
  const VALUES = ['value', 'aria-valuenow', 'aria-valuetext'];
  const strip = (el) => {
    // These two are never empty; names are made from their attributes only.
    const typed = !['range', 'color'].includes(el.type) && el.value !== '';
    if (typed || VALUES.some((name) => el.getAttribute(name))) held += 1;
    el.value = '';
    for (const name of VALUES) el.removeAttribute(name);
  };
  const EDITABLE = '[contenteditable]:not([contenteditable=false]), [role=textbox], ' +
    '[role=searchbox], [role=spinbutton], [role=slider], [role=combobox]:not(select)';
  const empty = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) empty(el.shadowRoot);
      if (el instanceof HTMLInputElement) {
        // The value of these is their label; of a checkbox it is never shown.
        const label = ['button', 'submit', 'reset', 'image', 'checkbox', 'radio'];
        if (!label.includes(el.type)) strip(el);
      } else if (el instanceof HTMLTextAreaElement) {
        strip(el);
      } else if (el instanceof HTMLSelectElement) {
        if (el.selectedIndex >= 0) held += 1;
        el.selectedIndex = -1;
      } else if (el.matches(EDITABLE)) {
        if (el.textContent || VALUES.some((name) => el.getAttribute(name))) held += 1;
        el.textContent = '';
        for (const name of VALUES) el.removeAttribute(name);
      }
    }
  };
  empty(document);
  return held;
})()`;

const FIELD = /^(\s*)- '?(?:textbox|searchbox|combobox|spinbutton|slider)\b/;
/** The key of a line: quoted when the name holds a character YAML would read. */
const KEY = /^\s*- (?:'(?:[^']|'')*'|[a-z]+(?: "(?:[^"\\]|\\.)*")?(?: \[[^\]]*\])*)/;
const LINK = /^(\s*- \/url: )"?(.*?)"?$/;

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Only the path of a link to the page's own address; the rest may hold a token or a name. */
function linkText(target: string, page: string): string {
  const url = URL.parse(target, page);
  return url !== null && url.origin === new URL(page).origin ? url.pathname : '<other address>';
}

/**
 * The outline without what fields hold, as a second net behind `EMPTY_FIELDS`: below a field
 * only its placeholder and the options of a list stay.
 */
export function cleanOutline(outline: string, page: string): string {
  const kept: string[] = [];
  let field = -1;
  for (const line of outline.split('\n')) {
    if (field >= 0 && indentOf(line) > field) {
      if (/^\s*- (?:\/placeholder:|option\b)/.test(line))
        kept.push(line.replace(' [selected]', ''));
      continue;
    }
    const isField = FIELD.test(line);
    field = isField ? indentOf(line) : -1;
    if (isField) {
      kept.push(KEY.exec(line)?.[0] ?? `${' '.repeat(field)}- textbox`);
    } else {
      kept.push(line.replace(LINK, (_, key: string, to: string) => `${key}${linkText(to, page)}`));
    }
  }
  return kept.join('\n');
}

/** Notes a page's errors from its first moment and describes it at the end. */
export class PageWatch {
  readonly #page: Page;
  readonly #origin: string;
  #scriptErrors = 0;
  #serverErrors = 0;

  constructor(page: Page, origin: string) {
    this.#page = page;
    this.#origin = origin;
    page.on('pageerror', () => {
      this.#scriptErrors += 1;
    });
    page.on('response', (answer) => {
      const own = URL.parse(answer.url())?.origin === origin;
      if (own && answer.status() >= 500) this.#serverErrors += 1;
    });
  }

  /** Undefined when the page is not one of the configured address; it empties the fields. */
  async view(): Promise<PageView | undefined> {
    const page = this.#page;
    await page.waitForLoadState('networkidle', { timeout: SETTLE_MS }).catch(() => undefined);
    // Throws when it fails, and then there is no view at all.
    await page.evaluate(EMPTY_FIELDS);
    const outline = await page.locator('body').ariaSnapshot();
    // The page filled a field again meanwhile: its value may stand in the outline.
    if ((await page.evaluate(EMPTY_FIELDS)) !== 0) return undefined;
    const title = await page.title();
    const url = page.url();
    const { origin, pathname } = new URL(url);
    if (origin !== this.#origin) return undefined;
    return {
      path: pathname.slice(0, MAX_PATH),
      title: title.slice(0, 200),
      outline: cleanOutline(outline, url).slice(0, MAX_RAW),
      scriptErrors: this.#scriptErrors,
      serverErrors: this.#serverErrors,
    };
  }
}
