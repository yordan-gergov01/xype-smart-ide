// Text from outside on the panel's pages: always escaped, hidden characters always codes.

import { printable } from 'factory-spine';

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);
}

export const shown = (text: string): string => escapeHtml(printable(text));
