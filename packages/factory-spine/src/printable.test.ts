import { describe, expect, it } from 'vitest';

import { printable } from '#spine/printable.ts';

describe('printable', () => {
  it.each([
    ['a terminal escape', '\u001B', '001B'],
    ['a carriage return', '\r', '000D'],
    ['a bidirectional override', '\u202E', '202E'],
    ['a zero-width space', '\u200B', '200B'],
    ['a line separator', '\u2028', '2028'],
    ['a variation selector', '\u{E0100}', 'E0100'],
    ['a Hangul filler', '\u3164', '3164'],
    ['a no-break space', '\u00A0', '00A0'],
    ['a blank Braille pattern', '\u2800', '2800'],
    ['a private use character', '\uE000', 'E000'],
  ])('shows %s as a code', (_what, char, code) => {
    expect(printable(`a${char}b`)).toBe(`a<U+${code}>b`);
  });

  it('keeps ordinary text in any script', () => {
    const text = 'Критерий: a, б, 中\n\t- done ✓\r\n';
    expect(printable(text)).toBe(text.replace('\r', ''));
  });
});
