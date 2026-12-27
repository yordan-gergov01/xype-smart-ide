// The build for another package: the IDE's extension ships the page in its own `dist`.

import { fileURLToPath } from 'node:url';

import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * The same page as `npm run build`, in `folder`, which is emptied first.
 *
 * @param {string} folder
 */
export async function buildDashboard(folder) {
  await build({
    root,
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    logLevel: 'warn',
    build: { outDir: folder, emptyOutDir: true },
  });
}
