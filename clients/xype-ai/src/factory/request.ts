// What a job's page may ask for: one action from the list, with the person's own words when
// the action sends some. Never a path, a link or the text that was shown.

import { PANEL } from 'xype-config';

import { isActionId, WITH_TEXT, type ActionId } from './actions.ts';

export interface PageRequest {
  /** The drawing of the page it comes from: a click on an older one is not obeyed. */
  readonly page: string;
  readonly action: ActionId;
  readonly text: string;
}

export function parseRequest(message: unknown): PageRequest | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const { page, action, text } = message as Readonly<Record<string, unknown>>;
  if (typeof page !== 'string' || !isActionId(action)) return undefined;
  if (!WITH_TEXT.has(action)) return { page, action, text: '' };
  if (typeof text !== 'string' || text.length > PANEL.maxText) return undefined;
  return { page, action, text };
}
