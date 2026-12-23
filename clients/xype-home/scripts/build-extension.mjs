// Builds dist/: the bundled entry (CommonJS, as VS Code loads it), the themes generated from
// the design tokens, and the mark.

import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { colors } from '@xype/design-tokens';

import { colorTheme } from '../src/theme/theme.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

await rm(`${root}dist`, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { extension: 'src/extension/extension.ts' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outdir: `${root}dist`,
  outExtension: { '.js': '.cjs' },
  external: ['vscode'],
  tsconfig: 'tsconfig.json',
  logLevel: 'warning',
});

await mkdir(`${root}dist/themes`, { recursive: true });
for (const type of /** @type {const} */ (['dark', 'light'])) {
  const theme = colorTheme(type, colors[type]);
  await writeFile(`${root}dist/themes/${type}.json`, `${JSON.stringify(theme, null, 2)}\n`);
}
await copyFile(
  fileURLToPath(import.meta.resolve('@xype/design-tokens/mark.png')),
  `${root}dist/mark.png`,
);
