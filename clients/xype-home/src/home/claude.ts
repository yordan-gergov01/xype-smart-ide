// The Claude sign-in on the home page. `xype-ai` says it in words; its answer comes from
// another extension, so it is read defensively.

import { escapeHtml } from './html.ts';

/** The inside of the page's Claude section; empty when nobody answered. */
export function claudeHtml(answer: unknown): string {
  if (typeof answer !== 'object' || answer === null) return '';
  const { short, detail, action } = answer as Readonly<Record<string, unknown>>;
  if (typeof short !== 'string' || typeof detail !== 'string' || typeof action !== 'string') {
    return '';
  }
  return (
    `<h2 id="claude-title">Claude</h2><p><strong>${escapeHtml(short)}</strong></p>` +
    `<p>${escapeHtml(detail)}</p><button data-ask="claude">${escapeHtml(action)}</button>`
  );
}
