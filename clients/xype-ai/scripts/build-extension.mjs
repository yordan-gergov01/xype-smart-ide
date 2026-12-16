// Bundles the extension host entry into dist/ as CommonJS: VS Code loads extensions with
// `require`, and the host provides `vscode`.

import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));

await rm(`${root}dist`, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { extension: 'src/extension/extension.ts' },
  bundle: true,
  platform: 'node',
  // The Node inside VS Code's Electron, below the repository's own Node 24.
  target: 'node22',
  format: 'cjs',
  outdir: `${root}dist`,
  outExtension: { '.js': '.cjs' },
  external: ['vscode'],
  tsconfig: 'tsconfig.json',
  sourcemap: true,
  logLevel: 'warning',
});
