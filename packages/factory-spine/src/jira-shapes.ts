import { InboundSourceError } from '#spine/errors.ts';
import { isRecord, type Fields } from '#spine/fields.ts';

// Jira's answers, looked at piece by piece; what has another form is refused, never guessed.

export function bad(): never {
  throw new InboundSourceError('Jira answered with a ticket in an unknown form');
}

export const record = (value: unknown): Fields => (isRecord(value) ? value : bad());
export const words = (value: unknown): string => (typeof value === 'string' ? value : bad());
export const list = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? (value as readonly unknown[]) : bad();

/** Only tickets of this project: a name goes into an address and into a folder's name. */
export function ticketOf(project: string, ref: string): string {
  const rest = ref.startsWith(`${project}-`) ? ref.slice(project.length + 1) : '';
  if (/^[1-9][0-9]{0,9}$/.test(rest)) return ref;
  throw new InboundSourceError(`only tickets of the Jira project ${project} can be used`);
}
