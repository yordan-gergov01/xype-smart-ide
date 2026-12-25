import { DocumentRefusedError } from '#spine/errors.ts';
import { isRecord, onlyKeys, type Fields } from '#spine/fields.ts';
import { MAX_DOC_CHARS } from '#spine/stage-docs.ts';

/** How a step finds an element: the way a person or a screen reader names it, never a selector. */
export type Target =
  | { readonly role: string; readonly name?: string }
  | { readonly label: string }
  | { readonly text: string }
  | { readonly placeholder: string }
  | { readonly testId: string };

export const STATES = ['enabled', 'disabled', 'checked', 'unchecked'] as const;
export const KEYS = [
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
] as const;

/**
 * One step of a browser check. The set is closed: the agent writes data, and the spine's own
 * program decides what each step does (ADR-0052).
 */
export type BrowserStep =
  | { readonly do: 'open'; readonly path: string }
  | { readonly do: 'reload' }
  | { readonly do: 'click'; readonly target: Target }
  | { readonly do: 'fill'; readonly target: Target; readonly value: string }
  | { readonly do: 'select'; readonly target: Target; readonly value: string }
  | { readonly do: 'press'; readonly key: (typeof KEYS)[number] }
  | { readonly do: 'see'; readonly target: Target }
  | { readonly do: 'gone'; readonly target: Target }
  | { readonly do: 'read'; readonly target: Target; readonly text: string }
  | { readonly do: 'value'; readonly target: Target; readonly value: string }
  | { readonly do: 'state'; readonly target: Target; readonly is: (typeof STATES)[number] }
  | { readonly do: 'at'; readonly path: string };

/** A check of one acceptance criterion (`C1`). */
export interface BrowserCheck {
  readonly criterion: string;
  readonly title: string;
  readonly steps: readonly BrowserStep[];
}

/** What the verifier wrote: every criterion has checks, or a reason why it has none. */
export interface CheckPlan {
  readonly checks: readonly BrowserCheck[];
  readonly unchecked: readonly { readonly criterion: string; readonly reason: string }[];
}

export const MAX_CHECKS = 40;
export const MAX_STEPS = 30;
const MAX_TEXT = 300;

const EXPECTS: ReadonlySet<string> = new Set(['see', 'gone', 'read', 'value', 'state', 'at']);
/** These need the page to show something: an empty page passes `gone`, and `at` only names it. */
const SHOWS: ReadonlySet<string> = new Set(['see', 'read', 'value', 'state']);

function fail(problem: string): never {
  throw new DocumentRefusedError(`the agent's checks.json ${problem}`);
}

function record(value: unknown, keys: readonly string[], what: string): Fields {
  if (!isRecord(value) || !onlyKeys(value, keys)) fail(`has a wrong or unknown field in ${what}`);
  return value;
}

function text(value: unknown, what: string, max = MAX_TEXT): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    fail(`needs a text of at most ${String(max)} characters in ${what}`);
  }
  // A line break could add a line of its own to the report a person reads.
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) fail(`needs a text of one line in ${what}`);
  return value;
}

function oneOf<T extends string>(values: readonly T[], value: unknown, what: string): T {
  const known = values.find((item) => item === value);
  if (known === undefined) fail(`needs one of ${values.join(', ')} in ${what}`);
  return known;
}

/** A path of the configured address: it can never name another one (`//host`, `/\host`). */
function pathOf(value: unknown, what: string): string {
  const path = text(value, what);
  const base = 'https://xype.invalid';
  if (!/^\/(?![\\/])[\x21-\x7e]*$/.test(path) || new URL(path, base).origin !== base) {
    fail(`needs a path like /projects?tab=1 in ${what}`);
  }
  return path;
}

function targetOf(value: unknown, what: string): Target {
  const where = `the target of ${what}`;
  const target = record(value, ['role', 'name', 'label', 'text', 'placeholder', 'testId'], where);
  const kinds = (['role', 'label', 'text', 'placeholder', 'testId'] as const).filter(
    (kind) => target[kind] !== undefined,
  );
  const [kind] = kinds;
  if (kind === undefined || kinds.length > 1) fail(`needs exactly one way to find ${where}`);
  if (kind !== 'role') {
    if (target.name !== undefined) fail(`allows a name only next to a role in ${where}`);
    return { [kind]: text(target[kind], where) } as unknown as Target;
  }
  const role = text(target.role, where);
  if (!/^[a-z]{3,20}$/.test(role)) fail(`needs an ARIA role in ${where}`);
  return target.name === undefined ? { role } : { role, name: text(target.name, where) };
}

/** The fields each step has next to `do`, and how each is read. */
const FIELDS: Readonly<
  Record<BrowserStep['do'], Readonly<Record<string, (value: unknown, what: string) => unknown>>>
> = {
  open: { path: pathOf },
  reload: {},
  click: { target: targetOf },
  fill: { target: targetOf, value: text },
  select: { target: targetOf, value: text },
  press: { key: (value, what) => oneOf(KEYS, value, what) },
  see: { target: targetOf },
  gone: { target: targetOf },
  read: { target: targetOf, text },
  value: { target: targetOf, value: text },
  state: { target: targetOf, is: (value, what) => oneOf(STATES, value, what) },
  at: { path: pathOf },
};

function stepOf(value: unknown, what: string): BrowserStep {
  const kind = isRecord(value) ? value.do : undefined;
  const known = oneOf(Object.keys(FIELDS), kind, `"do" of ${what}`) as BrowserStep['do'];
  const fields = FIELDS[known];
  const given = record(value, ['do', ...Object.keys(fields)], what);
  const read = Object.entries(fields).map(([name, as]) => [name, as(given[name], what)]);
  return { do: known, ...Object.fromEntries(read) } as BrowserStep;
}

function checkOf(value: unknown, index: number): BrowserCheck {
  const what = `check ${String(index + 1)}`;
  const { criterion, title, steps } = record(value, ['criterion', 'title', 'steps'], what);
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS) {
    fail(`needs 1 to ${String(MAX_STEPS)} steps in ${what}`);
  }
  const read = steps.map((step, i) => stepOf(step, `step ${String(i + 1)} of ${what}`));
  if (read[0]?.do !== 'open') fail(`must begin ${what} with the step "open"`);
  if (!EXPECTS.has(read.at(-1)?.do ?? '')) fail(`must end ${what} with an expectation`);
  const loaded = read.findLastIndex((step) => step.do === 'open' || step.do === 'reload');
  if (!read.slice(loaded).some((step) => SHOWS.has(step.do))) {
    fail(
      `needs "see", "read", "value" or "state" after the last page load of ${what}: ` +
        'an empty page passes "gone" and "at" too',
    );
  }
  return { criterion: text(criterion, what, 10), title: text(title, what), steps: read };
}

function parsed(document: string): Fields {
  if (document.length > MAX_DOC_CHARS) {
    fail(`is longer than ${String(MAX_DOC_CHARS)} characters`);
  }
  let value: unknown;
  try {
    value = JSON.parse(document);
  } catch {
    fail('is not JSON');
  }
  return record(value, ['checks', 'unchecked'], 'the document');
}

/**
 * Reads the verifier's document. Every criterion of the approved spec is there: with checks,
 * or with a reason why a browser cannot check it, never both and never left out.
 */
export function parseCheckPlan(document: string, criteria: readonly string[]): CheckPlan {
  const { checks, unchecked } = parsed(document);
  if (!Array.isArray(checks) || !Array.isArray(unchecked)) {
    fail('needs the lists "checks" and "unchecked"');
  }
  if (checks.length > MAX_CHECKS) fail(`has more than ${String(MAX_CHECKS)} checks`);
  const plan: CheckPlan = {
    checks: checks.map(checkOf),
    unchecked: unchecked.map((item, i) => {
      const what = `unchecked ${String(i + 1)}`;
      const { criterion, reason } = record(item, ['criterion', 'reason'], what);
      return { criterion: text(criterion, what, 10), reason: text(reason, what) };
    }),
  };
  const checked = new Set(plan.checks.map(({ criterion }) => criterion));
  const left = plan.unchecked.map(({ criterion }) => criterion);
  if ([...checked, ...left].some((name) => !criteria.includes(name))) {
    fail('names a criterion the spec does not have');
  }
  for (const name of criteria) {
    const times = (checked.has(name) ? 1 : 0) + left.filter((item) => item === name).length;
    if (times === 0) fail(`leaves out ${name}`);
    if (times > 1) fail(`has ${name} both checked and unchecked, or unchecked twice`);
  }
  return plan;
}
