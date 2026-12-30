// What the page and the extension say to each other in the IDE (ADR-0054). Everything is
// plain JSON; no message carries a token.

import type { LiveItem } from './hub.ts';

/** One end of the channel between the page and the extension. */
export interface Port {
  post(message: unknown): void;
  /** Returns the unsubscribe. */
  onMessage(listener: (message: unknown) => void): () => void;
}

/** The calls that ask about a period. */
const REPORTS = ['spending', 'cycle-time', 'evaluation'] as const;

/** `id` names one call; the page counts them up. */
export type PageCall =
  | { readonly kind: 'sign-in'; readonly clientId: string; readonly clientSecret: string }
  | {
      readonly kind: (typeof REPORTS)[number];
      readonly first: string;
      readonly last: string;
    }
  | { readonly kind: 'board' | 'follow' };

export type PageMessage =
  | { readonly kind: 'hello' | 'sign-out' }
  | { readonly kind: 'cancel'; readonly id: number }
  | (PageCall & { readonly id: number });

export interface SentError {
  readonly name: string;
  readonly retryAfterMs?: number;
}

export type HubMessage =
  | { readonly kind: 'session'; readonly signedIn: boolean }
  | { readonly kind: 'item'; readonly id: number; readonly item: LiveItem }
  | { readonly kind: 'answer'; readonly id: number; readonly value: unknown }
  | { readonly kind: 'failed'; readonly id: number; readonly error: SentError };

/** Of a client id or secret; both are far shorter. */
export const LONGEST_TEXT = 200;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= LONGEST_TEXT;
}

function isDay(value: unknown): value is string {
  return typeof value === 'string' && DAY.test(value);
}

/** The page is not trusted: anything but a known message with valid parts is undefined. */
export function parsePageMessage(message: unknown): PageMessage | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const { kind, id, ...parts } = message as Record<string, unknown>;
  if (kind === 'hello' || kind === 'sign-out') return { kind };
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return undefined;
  if (kind === 'cancel') return { kind, id };
  const call = parseCall(kind, parts);
  return call && { ...call, id };
}

function parseCall(kind: unknown, parts: Record<string, unknown>): PageCall | undefined {
  switch (kind) {
    case 'board':
    case 'follow':
      return { kind };
    case 'sign-in': {
      const { clientId, clientSecret } = parts;
      return isText(clientId) && isText(clientSecret)
        ? { kind, clientId, clientSecret }
        : undefined;
    }
    default:
      return parseReport(kind, parts);
  }
}

function parseReport(
  kind: unknown,
  { first, last }: Record<string, unknown>,
): PageCall | undefined {
  const report = REPORTS.find((known) => known === kind);
  return report !== undefined && isDay(first) && isDay(last)
    ? { kind: report, first, last }
    : undefined;
}
