import { colors } from '@xype/design-tokens';
import { expect, test } from 'vitest';

import { colorTheme } from './theme.ts';

test.each(['dark', 'light'] as const)('the %s theme uses only brand colours', (type) => {
  const theme = colorTheme(type, colors[type]);
  const brand: readonly string[] = Object.values(colors[type]);
  for (const [key, value] of Object.entries(theme.colors)) {
    expect(value, key).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/);
    expect(brand, key).toContain(value.slice(0, 7));
  }
  expect(theme.colors['editor.background']).toBe(colors[type].background);
  expect(theme.include).toBe(`../../../theme-defaults/themes/2026-${type}.json`);
});
