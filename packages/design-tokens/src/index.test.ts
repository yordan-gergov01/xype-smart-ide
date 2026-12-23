import { expect, test } from 'vitest';

import { colors, cssVariables, type ColorToken, type ThemeName } from './index.ts';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const TEXT_ON: readonly (readonly [ColorToken, ColorToken])[] = [
  ['foreground', 'background'],
  ['foreground', 'raised'],
  ['muted', 'background'],
  ['muted', 'raised'],
  ['link', 'background'],
  ['onPrimary', 'primary'],
];

test.each<ThemeName>(['dark', 'light'])('text in the %s theme meets WCAG AA', (theme) => {
  for (const [text, background] of TEXT_ON) {
    const ratio = contrast(colors[theme][text], colors[theme][background]);
    expect(ratio, `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
  }
});

test('tokens become CSS custom properties', () => {
  const css = cssVariables('dark');
  expect(css).toContain('--xype-on-primary: #080808;');
  expect(css).toContain('--xype-font-sans: "Space Grotesk"');
});
