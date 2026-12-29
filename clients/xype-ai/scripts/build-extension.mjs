// Builds dist/ (or the folder given as the only argument):
//   extension.cjs   the extension host's entry; VS Code loads it with `require`
//   xype-factory/   the factory's command line with the pack's and the spine's files beside
//                   it, at the places their code looks for them, so the installed IDE needs
//                   no checkout. The stage guard refuses commands that name this folder.
//   dashboard/      the dashboard's page (clients/webview-ui) for a tab of the IDE

import { cp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { buildDashboard } from 'webview-ui/build';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(root, 'dist'));
const factory = path.join(dist, 'xype-factory');
/** @param {string} name */
const sourceOf = (name) => path.dirname(fileURLToPath(import.meta.resolve(name)));
const [pack, spine] = [sourceOf('factory-pack'), sourceOf('factory-spine')];

/** @type {import('esbuild').BuildOptions} */
const common = {
  absWorkingDir: root,
  bundle: true,
  platform: 'node',
  tsconfig: 'tsconfig.json',
  logLevel: 'warning',
};

await rm(dist, { recursive: true, force: true });
await build({
  ...common,
  entryPoints: { extension: 'src/extension/extension.ts' },
  // The Node inside VS Code's Electron may be older than the repository's own.
  target: 'node22',
  format: 'cjs',
  outdir: dist,
  outExtension: { '.js': '.cjs' },
  external: ['vscode'],
  sourcemap: true,
  // CommonJS has no `import.meta`. The files the spine names by it are the command line's,
  // so both compute the same fingerprints of them.
  define: { 'import.meta.url': 'factoryUrl', 'import.meta.main': 'false' },
  banner: {
    js: "const factoryUrl = require('node:url').pathToFileURL(require('node:path').join(__dirname, 'xype-factory', 'cli.mjs')).href;",
  },
});
await build({
  ...common,
  entryPoints: { cli: path.join(spine, 'cli.ts') },
  target: 'node24',
  format: 'esm',
  outdir: factory,
  outExtension: { '.js': '.mjs' },
});
// Claude Code starts the box server next to an agent that runs commands.
await build({
  ...common,
  entryPoints: [path.join(spine, 'box', 'server.ts')],
  target: 'node24',
  format: 'esm',
  outfile: path.join(factory, 'server.ts'),
});
// The program of the browser checks runs on its own; its driver is too large and too
// dynamic to bundle, so it goes along as it is, with its licence.
await build({
  ...common,
  entryPoints: [path.join(spine, 'browser', 'check.ts')],
  target: 'node24',
  format: 'esm',
  external: ['playwright-core'],
  outfile: path.join(factory, 'browser', 'check.ts'),
});
const driver = createRequire(path.join(spine, 'cli.ts')).resolve('playwright-core/package.json');
await cp(path.dirname(driver), path.join(factory, 'node_modules', 'playwright-core'), {
  recursive: true,
});
for (const folder of ['agents', 'hooks', 'templates']) {
  await cp(path.join(pack, folder), path.join(factory, folder), { recursive: true });
}
for (const file of ['job-object.ps1', 'launch.ts', 'credential.ps1']) {
  await cp(path.join(spine, file), path.join(factory, file));
}
await buildDashboard(path.join(dist, 'dashboard'));
