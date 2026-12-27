import type { Locator, Page } from 'playwright-core';

/** Also one that a page shows in clear text. */
const PASSWORD = 'input[type=password i], input[autocomplete*=password i]';
const TYPED_INTO = 'input, textarea';

/** What the functions in the page use of an element; the program itself has no page. */
interface PageElement {
  readonly localName: string;
  readonly textContent: string | null;
  readonly children: Iterable<PageElement>;
  readonly labels?: Iterable<PageElement> | null;
  /** Of a label. */
  readonly control?: PageElement | null;
  readonly ariaLabelledByElements?: readonly PageElement[] | null;
  readonly shadowRoot: { readonly children: Iterable<PageElement> } | null;
  readonly assignedElements?: () => readonly PageElement[];
  readonly getAttribute: (name: string) => string | null;
  readonly matches: (selector: string) => boolean;
  readonly getRootNode: () => {
    readonly getElementById?: (id: string) => PageElement | null;
    readonly querySelectorAll?: (selector: string) => Iterable<PageElement>;
  };
}

/** Kept in the page for as long as its document lives. */
interface Known {
  /** Names the document, to notice when the page went on to another. */
  readonly document: string;
  readonly remember: (el: PageElement) => void;
  readonly secret: (el: PageElement) => boolean;
}
type Store = Record<symbol, Known | undefined>;

// The next three functions run in the page, so each uses nothing from outside itself.

/**
 * Notes fields for a password. One stays known when the page makes an ordinary field of it, or
 * puts another element with the same id, name or label in its place.
 */
function remember(elements: readonly PageElement[], password: string): string {
  const start = (): Known => {
    const fields = new WeakSet<PageElement>();
    const known = new Set<string>();
    const marks = (el: PageElement): string[] =>
      [
        ...['id', 'name', 'aria-label'].map((name) => [name, el.getAttribute(name)] as const),
        ...[...(el.labels ?? [])].map((label) => ['label', label.textContent] as const),
      ].flatMap(([kind, text]) => ((text ?? '').trim() === '' ? [] : `${kind} ${String(text)}`));
    return {
      document: String(Math.random()),
      remember: (el) => {
        fields.add(el);
        for (const mark of marks(el)) known.add(mark);
      },
      secret: (el) =>
        fields.has(el) ||
        el.matches(password) ||
        (el.matches('input, textarea') && marks(el).some((mark) => known.has(mark))),
    };
  };
  const store = globalThis as unknown as Store;
  const known = (store[Symbol.for('xype.password-fields')] ??= start());
  elements.forEach(known.remember);
  return known.document;
}

/** Whether any of the elements is a field for a password; undefined in another document. */
function isPassword(elements: readonly PageElement[]): boolean | undefined {
  const known = (globalThis as unknown as Store)[Symbol.for('xype.password-fields')];
  return known && elements.some(known.secret);
}

/**
 * Whether the name of any of the elements could be made from what a password field holds;
 * undefined in another document. Names are made from labels, and for some roles from the
 * content, and a field there counts with its value. It follows more than a browser would,
 * never less.
 */
function namedByPassword(elements: readonly PageElement[], role: string): boolean | undefined {
  const known = (globalThis as unknown as Store)[Symbol.for('xype.password-fields')];
  if (known === undefined) return undefined;
  const NAMED_FROM_CONTENT =
    'button cell checkbox columnheader gridcell heading link menuitem menuitemcheckbox ' +
    'menuitemradio option radio row rowheader switch tab tooltip treeitem';
  const refs = (el: PageElement, name: string): PageElement[] =>
    (el.getAttribute(name) ?? '')
      .split(/\s+/)
      .flatMap((id) => (id === '' ? [] : (el.getRootNode().getElementById?.(id) ?? [])));
  // A page's own kind of element may have labels, but does not say so.
  const own = (el: PageElement): PageElement[] =>
    [...(el.getRootNode().querySelectorAll?.('label') ?? [])].filter((at) => at.control === el);
  const labels = (el: PageElement): PageElement[] =>
    el.localName.includes('-') ? own(el) : [...(el.labels ?? [])];
  const namedBy = (el: PageElement): PageElement[] => [
    ...(el.ariaLabelledByElements ?? []),
    ...refs(el, 'aria-labelledby'),
  ];
  const inside = (el: PageElement): PageElement[] => [
    ...el.children,
    ...(el.shadowRoot?.children ?? []),
    ...(el.assignedElements?.() ?? []),
    ...refs(el, 'aria-owns'),
  ];
  const reaches = (from: PageElement[], seen: Set<PageElement>): boolean => {
    for (let el = from.pop(); el !== undefined; el = from.pop()) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (known.secret(el)) return true;
      from.push(...inside(el), ...labels(el), ...namedBy(el));
    }
    return false;
  };
  return elements.some((el) => {
    const all = NAMED_FROM_CONTENT.split(' ').includes(role) || el.localName === 'summary';
    const naming = ['legend', 'caption', 'figcaption', 'title'];
    const content = inside(el).filter((child) => all || naming.includes(child.localName));
    // A field's own value is no part of the name that its label or its content gives it.
    const around = reaches([...labels(el), ...content], new Set([el]));
    return around || reaches(namedBy(el), new Set());
  });
}

/** The answer of a page; undefined when it went on to another document meanwhile. */
async function ask<T>(
  at: Locator,
  question: (elements: readonly PageElement[], about: string) => T | undefined,
  about = '',
): Promise<T | undefined> {
  try {
    return await at.evaluateAll<T | undefined, string>(question as never, about);
  } catch (error) {
    if (error instanceof Error && /context was destroyed/i.test(error.message)) return undefined;
    throw error;
  }
}

/**
 * Keeps an agent's steps from learning what a password field holds. A step that could compare
 * it is refused whatever it compares with, so a wrong guess looks like a right one (ADR-0056).
 */
export class PasswordGuard {
  readonly #page: Page;
  readonly #label: string | undefined;

  /** `label` names the configured password field; a page may never hide what is typed there. */
  constructor(page: Page, label: string | undefined) {
    this.#page = page;
    this.#label = label;
  }

  /** Notes the password fields there are now. Names the document, or is undefined between two. */
  async remember(): Promise<string | undefined> {
    const document = await ask(this.#page.locator(PASSWORD), remember, PASSWORD);
    if (this.#label === undefined) return document;
    const configured = this.#page.getByLabel(this.#label, { exact: true });
    const field = configured.and(this.#page.locator(TYPED_INTO));
    return (await ask(field, remember, PASSWORD)) === document ? document : undefined;
  }

  /** Also true when nobody can tell. */
  async isPassword(at: Locator): Promise<boolean> {
    return (await ask(at, isPassword)) !== false;
  }

  /**
   * About all elements of the role, so it says nothing about a name. Undefined when the page
   * went on since `remember`.
   */
  async namesHoldPassword(role: string): Promise<boolean | undefined> {
    return ask(
      this.#page.getByRole(role as Parameters<Page['getByRole']>[0]),
      namedByPassword,
      role,
    );
  }
}
