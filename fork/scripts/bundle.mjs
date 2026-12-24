// Which files of an extension go into the IDE. The manifest's own `files` list decides, so
// an extension that grows a folder ships it without a change here.

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { readJson } from './cli.mjs';

// How a manifest names its own files: a relative path or an image.
const FILE_NAME = /^\.\/|^[\w./-]+\.(svg|png)$/;
const DEV_FIELDS = ['devDependencies', 'scripts', 'private', 'files'];

export class BundleError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'BundleError';
  }
}

/**
 * Every string inside a manifest value.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function strings(value) {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(strings);
}

/**
 * @param {string} source
 * @param {string} relative
 */
function isFile(source, relative) {
  const file = path.join(source, relative);
  return existsSync(file) && statSync(file).isFile();
}

/**
 * Files the manifest refers to but the bundle would lack: without this check the IDE would
 * start with a silent hole, such as a panel without its icon.
 *
 * @param {string} source
 * @param {Record<string, unknown>} manifest
 * @param {readonly string[]} files
 */
function missingFiles(source, manifest, files) {
  const named = strings([manifest.icon, manifest.contributes])
    .filter((name) => FILE_NAME.test(name) || isFile(source, name))
    .concat(strings(manifest.main));
  const shipped = files.map((file) => path.normalize(file));
  return named
    .map((name) => path.normalize(name))
    .filter(
      (name) =>
        !isFile(source, name) ||
        !shipped.some((entry) => name === entry || name.startsWith(entry + path.sep)),
    );
}

/**
 * Puts a Node.js with its licence next to the factory's command line (ADR-0050): the IDE's
 * own executable cannot run it, and a clean machine has no other.
 *
 * @param {string} executable the `node.exe` of an unpacked Node.js release
 * @param {string} dist the extension's `dist` folder in the package
 */
export function bundleNode(executable, dist) {
  if (!isFile(dist, 'xype-factory/cli.mjs')) {
    throw new BundleError(`${dist}: the factory's command line is not built.`);
  }
  const license = path.join(path.dirname(executable), 'LICENSE');
  if (!existsSync(license)) throw new BundleError(`${executable}: no LICENSE beside it.`);
  const target = path.join(dist, 'node');
  mkdirSync(target, { recursive: true });
  copyFileSync(executable, path.join(target, 'node.exe'));
  copyFileSync(license, path.join(target, 'LICENSE'));
}

/**
 * Copies one built extension into the packaged app, without its development fields.
 *
 * @param {string} source
 * @param {string} extensionsDir
 */
export function bundleExtension(source, extensionsDir) {
  const manifest = readJson(path.join(source, 'package.json'));
  const files = manifest.files;
  if (!Array.isArray(files) || files.length === 0) {
    throw new BundleError(`${source}: package.json needs a "files" list.`);
  }
  if (Object.keys(manifest.dependencies ?? {}).length > 0) {
    throw new BundleError(`${source}: bundle the runtime dependencies into dist first.`);
  }
  const missing = missingFiles(source, manifest, files);
  if (missing.length > 0) {
    throw new BundleError(`${source}: not built or not in "files": ${missing.join(', ')}`);
  }
  const target = path.join(extensionsDir, path.basename(source));
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const file of files) {
    cpSync(path.join(source, file), path.join(target, file), {
      recursive: true,
      filter: (name) => !name.endsWith('.map'),
    });
  }
  const shipped = Object.entries(manifest).filter(([key]) => !DEV_FIELDS.includes(key));
  writeFileSync(
    path.join(target, 'package.json'),
    `${JSON.stringify(Object.fromEntries(shipped), null, 2)}\n`,
  );
  return `${manifest.publisher}.${manifest.name}`;
}
