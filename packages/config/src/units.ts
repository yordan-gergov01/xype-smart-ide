// What the settings are written with.

// Frozen; marked pure where it is used, so a page is shipped only the groups it reads.
export function settings<T extends object>(values: T): Readonly<T> {
  for (const value of Object.values(values) as unknown[]) {
    if (typeof value === 'object' && value !== null) settings(value);
  }
  return Object.freeze(values);
}

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const KIB = 1024;
export const MIB = 1024 * KIB;
