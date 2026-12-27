import type { Locator, Page } from 'playwright-core';
import { beforeEach, describe, expect, it } from 'vitest';

import { PasswordGuard } from '#spine/browser/password-guard.ts';

// The guard's functions run in a page, where a real browser proves them
// (playwright-checker.test.ts). Here they get elements made by hand, one shape at a time.

interface Shape {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly children?: readonly Element[];
  readonly labels?: readonly Element[];
  readonly text?: string;
  readonly shadow?: readonly Element[];
  readonly slotted?: readonly Element[];
  readonly namedBy?: readonly Element[];
  /** The document it stands in: what ids and labels are looked up in. */
  readonly root?: { readonly ids?: Record<string, Element>; readonly labels?: readonly Element[] };
}

interface Element {
  readonly localName: string;
  control?: Element;
  attributes: Record<string, string>;
}

function element(localName: string, shape: Shape = {}): Element {
  const attributes = { ...shape.attributes };
  const { ids, labels } = shape.root ?? {};
  return {
    localName,
    attributes,
    textContent: shape.text ?? null,
    children: shape.children ?? [],
    ...(shape.labels && { labels: shape.labels }),
    shadowRoot: shape.shadow ? { children: shape.shadow } : null,
    ...(shape.slotted && { assignedElements: () => shape.slotted }),
    ...(shape.namedBy && { ariaLabelledByElements: shape.namedBy }),
    getAttribute: (name: string) => attributes[name] ?? null,
    matches: (selector: string) => {
      if (!selector.includes('password')) return ['input', 'textarea'].includes(localName);
      const { type, autocomplete = '' } = attributes;
      return localName === 'input' && (type === 'password' || autocomplete.includes('password'));
    },
    getRootNode: () => ({
      ...(ids && { getElementById: (id: string) => ids[id] ?? null }),
      ...(labels && { querySelectorAll: () => labels }),
    }),
  } as Element;
}

const secret = (attributes: Record<string, string> = {}, more: Shape = {}): Element =>
  element('input', { ...more, attributes: { type: 'password', ...attributes } });

type Ask = (elements: readonly Element[], about: string) => unknown;

/** What a locator finds; `and` keeps it, since the page made by hand knows what it holds. */
function found(elements: () => readonly Element[]): Locator {
  const at = {
    evaluateAll: (ask: Ask, about: string) => Promise.resolve().then(() => ask(elements(), about)),
    and: () => at,
  };
  return at as unknown as Locator;
}

/** A page with these password fields and these elements of the role a step names. */
function guardOf({ secrets = [], role = [], labelled = [], label }: Partial<Scene> = {}) {
  const page = {
    locator: () => found(() => secrets),
    getByRole: () => found(() => role),
    getByLabel: () => found(() => labelled),
  };
  return new PasswordGuard(page as unknown as Page, label);
}

interface Scene {
  readonly secrets: readonly Element[];
  readonly role: readonly Element[];
  readonly labelled: readonly Element[];
  readonly label: string;
}

/** The page goes on to another document. */
const goOn = () => Reflect.deleteProperty(globalThis, Symbol.for('xype.password-fields'));
beforeEach(goOn);

/** Whether a name of these elements could hold what a password field does. */
async function named(role: string, ...elements: readonly Element[]) {
  const guard = guardOf({ role: elements });
  await guard.remember();
  return guard.namesHoldPassword(role);
}

describe('names made from a password', () => {
  it('sees a password field in the content only for a role that is named from it', async () => {
    const inside = element('div', { children: [secret()] });
    expect(await named('row', element('tr', { children: [inside] }))).toBe(true);
    expect(await named('form', element('form', { children: [inside] }))).toBe(false);
    expect(await named('', element('summary', { children: [inside] }))).toBe(true);
    expect(await named('row', element('tr', { children: [element('td')] }))).toBe(false);
  });

  it.each(['legend', 'caption', 'figcaption'])(
    'follows a %s, which names its parent',
    async (tag) => {
      const naming = element(tag, { children: [secret()] });
      expect(await named('group', element('div', { children: [naming] }))).toBe(true);
    },
  );

  it('follows shadow roots, slots and owned elements', async () => {
    const pin = secret();
    const shapes: readonly Shape[] = [
      { shadow: [pin] },
      { slotted: [pin] },
      { attributes: { 'aria-owns': 'gone pin' }, root: { ids: { pin } } },
    ];
    for (const shape of shapes) expect(await named('cell', element('td', shape))).toBe(true);
    // Without a document to look the id up in, there is nothing to follow.
    const alone = element('td', { attributes: { 'aria-owns': 'pin' } });
    expect(await named('cell', alone)).toBe(false);
  });

  it('follows what names an element, also when that holds the element itself', async () => {
    const pin = secret({ 'aria-labelledby': 'around' }, { root: { ids: {} } });
    expect(await named('textbox', pin)).toBe(false);
    const around = element('span', { children: [secret()] });
    const byId = { attributes: { 'aria-labelledby': 'around' }, root: { ids: { around } } };
    expect(await named('button', element('button', byId))).toBe(true);
    expect(await named('button', element('button', { namedBy: [around] }))).toBe(true);
    const self: Element[] = [];
    const own = secret({}, { namedBy: [element('span', { children: self })] });
    self.push(own);
    expect(await named('textbox', own)).toBe(true);
  });

  it('counts a field in a label for every other element of the label, not for itself', async () => {
    const content: Element[] = [];
    const label = element('label', { children: content });
    const pin = secret({}, { labels: [label] });
    const box = element('input', { attributes: { type: 'checkbox' }, labels: [label] });
    content.push(box, pin);
    expect(await named('textbox', pin)).toBe(false);
    expect(await named('checkbox', box)).toBe(true);
  });

  it("finds the labels of a page's own kind of element, and no other", async () => {
    const label = element('label', { children: [secret()] });
    const own = element('x-box', { root: { labels: [label] } });
    expect(await named('checkbox', own)).toBe(false);
    label.control = own;
    expect(await named('checkbox', own)).toBe(true);
    expect(await named('checkbox', element('x-box'))).toBe(false);
  });
});

describe('fields known to be for a password', () => {
  it('stay known when the page shows what they hold', async () => {
    const pin = secret();
    const guard = guardOf({ secrets: [pin] });
    await guard.remember();
    pin.attributes.type = 'text';
    expect(await guard.isPassword(found(() => [pin]))).toBe(true);
    expect(await guard.isPassword(found(() => [element('input')]))).toBe(false);
  });

  it('are known again by id, name or label, but by nothing empty', async () => {
    const label = (text: string): Shape => ({ labels: [element('label', { text })] });
    const pins = [
      secret({ id: 'pin', name: ' ' }),
      secret({ name: 'code' }),
      secret({}, label('PIN')),
    ];
    const guard = guardOf({ secrets: pins });
    await guard.remember();
    const field = (attributes: Record<string, string>, more: Shape = {}) =>
      guard.isPassword(found(() => [element('input', { ...more, attributes })]));
    expect(await field({ id: 'pin' })).toBe(true);
    expect(await field({ name: 'code' })).toBe(true);
    expect(await field({}, label('PIN'))).toBe(true);
    expect(await field({ id: 'other', name: ' ' }, label(' '))).toBe(false);
    // Only a field can take the place of one.
    const text = element('p', { attributes: { id: 'pin' } });
    expect(await guard.isPassword(found(() => [text]))).toBe(false);
  });

  it('include the configured one, which a page may never hide', async () => {
    const shown = element('input');
    const guard = guardOf({ labelled: [shown], label: 'Password' });
    const document = await guard.remember();
    expect(document).toEqual(expect.any(String));
    expect(await guard.remember()).toBe(document);
    expect(await guard.isPassword(found(() => [shown]))).toBe(true);
  });
});

describe('a page that goes on to another document', () => {
  it('gives no answer about names, and lets no field pass', async () => {
    const guard = guardOf({ role: [element('tr')] });
    await guard.remember();
    goOn();
    expect(await guard.namesHoldPassword('row')).toBeUndefined();
    expect(await guard.isPassword(found(() => [element('input')]))).toBe(true);
  });

  it('is noticed between the two looks for password fields', async () => {
    const between = () => {
      goOn();
      return [];
    };
    const page = { locator: () => found(() => []), getByLabel: () => found(between) };
    const guard = new PasswordGuard(page as unknown as Page, 'Password');
    expect(await guard.remember()).toBeUndefined();
  });

  it('is told from a page that fails', async () => {
    const failing = (message: string) => {
      const page = { locator: () => ({ evaluateAll: () => Promise.reject(new Error(message)) }) };
      return new PasswordGuard(page as unknown as Page, undefined).remember();
    };
    expect(await failing('Execution context was destroyed, most likely…')).toBeUndefined();
    await expect(failing('Target crashed')).rejects.toThrow('Target crashed');
  });
});
