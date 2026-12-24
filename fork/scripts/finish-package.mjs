// Runs between upstream's packaging and its installer step:
//   node fork/scripts/finish-package.mjs --package <VSCode-win32-x64 folder>
// It adds the built-in XYPE extensions, the Node.js this script runs on for the factory's
// command line (.nvmrc), and refuses a package that may not be shipped.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { bundleExtension, bundleNode } from './bundle.mjs';
import { FORK, REPO, log, readJson } from './cli.mjs';
import { forbiddenParts } from './package-check.mjs';
import { assertPrivate } from './product.mjs';

const { values } = parseArgs({ options: { package: { type: 'string' } } });
if (!values.package) throw new Error('Pass --package <folder>.');
const app = path.join(path.resolve(values.package), 'resources/app');
if (!existsSync(path.join(app, 'node_modules.asar'))) {
  throw new Error(`${app} has no node_modules.asar: did upstream change its layout?`);
}

const forbidden = forbiddenParts(app);
if (forbidden.length > 0) throw new Error(`Not allowed in the package: ${forbidden.join(', ')}`);
assertPrivate(readJson(path.join(app, 'product.json')));

for (const source of readJson(path.join(FORK, 'extensions.json'))) {
  log(`Built in: ${bundleExtension(path.join(REPO, source), path.join(app, 'extensions'))}`);
}
bundleNode(process.execPath, path.join(app, 'extensions/xype-ai/dist'));
log(`Built in: Node.js ${process.version} for the factory`);
