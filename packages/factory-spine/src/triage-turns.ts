/**
 * Who comes next. A report keeps its place from the day it was first seen, so nobody can push it
 * back by reporting more; after a look without an answer its reports go to the end, and the
 * next look at them is half the size. So every report gets its turn, and one that spoils every
 * look is found.
 */
export interface Turns {
  /** Keys of what waits, the next one first. */
  readonly order: readonly string[];
  /** By key, in how many looks without an answer a report was. */
  readonly failed: ReadonlyMap<string, number>;
}

export const NO_TURNS: Turns = { order: [], failed: new Map() };

export const failuresOf = ({ failed }: Turns, key: string): number => failed.get(key) ?? 0;

/** How many reports of so many failures one look takes. */
export const sizeAfter = (failures: number, most: number): number =>
  Math.max(1, Math.floor(most / 2 ** failures));

/** Takes the first of every list, then the second: no source waits for all of another. */
function mixed(lists: readonly (readonly string[])[]): readonly string[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, at) =>
    lists.flatMap((list) => list.slice(at, at + 1)),
  ).flat();
}

/**
 * The places of what waits now; what is new comes last. `held` are places to keep although their
 * source said nothing now, `listed` is what stands in the list already.
 */
export function turnsNow(
  before: Turns,
  waiting: readonly (readonly string[])[],
  { held = [], listed = [] }: { held?: readonly string[]; listed?: readonly string[] } = {},
): Turns {
  const now = new Set([...waiting.flat(), ...held]);
  const known = new Set(before.order);
  const kept = new Set([...now, ...listed]);
  return {
    order: [
      ...before.order.filter((key) => now.has(key)),
      ...mixed(waiting.map((keys) => keys.filter((key) => !known.has(key)))),
    ],
    failed: new Map([...before.failed].filter(([key]) => kept.has(key))),
  };
}

export function toBack({ order, failed }: Turns, keys: readonly string[]): Turns {
  const last = new Set(keys);
  const isLast = (key: string): boolean => last.has(key);
  return { order: [...order.filter((key) => !isLast(key)), ...order.filter(isLast)], failed };
}

/** They need no turn any more; `forgiven` also forgets what went wrong with them. */
export function settled(
  { order, failed }: Turns,
  keys: readonly string[],
  { forgiven }: { readonly forgiven: boolean },
): Turns {
  const done = new Set(keys);
  return {
    order: order.filter((key) => !done.has(key)),
    failed: forgiven ? new Map([...failed].filter(([key]) => !done.has(key))) : failed,
  };
}

/** So many failures that a report is looked at alone. */
const aloneAt = (most: number): number => Math.floor(Math.log2(most)) + 1;

/** Whether a report that fails alone did so before: then a person has to read it. */
export const isHopeless = (turns: Turns, keys: readonly string[], most: number): boolean =>
  keys.length === 1 && keys.every((key) => failuresOf(turns, key) >= aloneAt(most));

export function afterFailure(turns: Turns, keys: readonly string[], most: number): Turns {
  const least = keys.length === 1 ? aloneAt(most) : 1;
  const failed = new Map(turns.failed);
  for (const key of keys) failed.set(key, Math.max(least, failuresOf(turns, key) + 1));
  return toBack({ ...turns, failed }, keys);
}
