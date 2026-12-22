// The brand tokens. Every colour is a value from xype.io's CSS (README.md); none is invented.

import tokens from './tokens.json' with { type: 'json' };

export type ThemeName = 'dark' | 'light';
export type ColorToken = keyof typeof tokens.dark;
export type ColorTokens = Readonly<Record<ColorToken, string>>;

export const colors: Readonly<Record<ThemeName, ColorTokens>> = {
  dark: tokens.dark,
  light: tokens.light,
};

export const fonts: Readonly<typeof tokens.font> = tokens.font;

/** The tokens as CSS custom properties (`--xype-on-primary: #080808;`), for a rule's body. */
export function cssVariables(theme: ThemeName): string {
  const variables = Object.entries({ ...colors[theme], ...prefixed(fonts) });
  return variables.map(([name, value]) => `--xype-${kebab(name)}: ${value};`).join('\n');
}

function prefixed(values: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([name, v]) => [`font-${name}`, v]));
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
