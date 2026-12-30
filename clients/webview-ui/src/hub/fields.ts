// Readers of untrusted JSON values. Each returns a checked value or throws
// `InvalidAnswerError` with the field's name.

import { InvalidAnswerError } from './errors.ts';

export type Fields = Readonly<Record<string, unknown>>;

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)$/;
const DAY = /^\d{4}-\d\d-\d\d$/;

export function fields(value: unknown, name: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InvalidAnswerError(name);
  }
  return value as Fields;
}

export function list<T>(value: unknown, name: string, item: (value: unknown) => T): readonly T[] {
  if (!Array.isArray(value)) throw new InvalidAnswerError(name);
  return value.map((entry) => item(entry));
}

export function nullable<T>(value: unknown, read: (value: unknown) => T): T | null {
  return value === null ? null : read(value);
}

export function text(value: unknown, name: string, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new InvalidAnswerError(name);
  return value;
}

export function oneOf<T extends string>(value: unknown, name: string, known: readonly T[]): T {
  const found = known.find((word) => word === value);
  if (found === undefined) throw new InvalidAnswerError(name);
  return found;
}

export function amount(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new InvalidAnswerError(name);
  }
  return value;
}

export function count(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value)) throw new InvalidAnswerError(name);
  return amount(value, name);
}

export function yes(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new InvalidAnswerError(name);
  return value;
}

export function time(value: unknown, name: string): Date {
  const date = new Date(text(value, name, TIME));
  if (Number.isNaN(date.getTime())) throw new InvalidAnswerError(name);
  return date;
}

export function day(value: unknown, name: string): string {
  const written = text(value, name, DAY);
  const date = new Date(`${written}T00:00:00Z`);
  // `2026-02-31` parses in some engines and rolls over to March.
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(written)) {
    throw new InvalidAnswerError(name);
  }
  return written;
}
