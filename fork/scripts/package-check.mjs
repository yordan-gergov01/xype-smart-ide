// What the packaged app may not contain: parts whose licences forbid shipping them with
// another product (ADR-0048).

import { existsSync, closeSync, openSync, readSync, readdirSync } from 'node:fs';
import path from 'node:path';

const FORBIDDEN = [
  '@vscode/copilot-api',
  '@vscode/vsce-sign',
  '@github/copilot',
  '@github/copilot-sdk',
  '@microsoft/copilot-sdk',
  '@anthropic-ai/claude-agent-sdk',
  'vsda',
];

/**
 * An asar archive starts with a pickled header: its JSON's length sits at byte 12.
 *
 * @param {string} file
 */
function readAsarHeader(file) {
  const fd = openSync(file, 'r');
  try {
    const prefix = Buffer.alloc(16);
    readSync(fd, prefix, 0, 16, 0);
    const json = Buffer.alloc(prefix.readUInt32LE(12));
    readSync(fd, json, 0, json.length, 16);
    return JSON.parse(json.toString('utf8'));
  } finally {
    closeSync(fd);
  }
}

/**
 * Every folder path in the archive.
 *
 * @param {{ files?: Record<string, any> }} folder
 * @param {string} [parent]
 * @returns {string[]}
 */
function archiveFolders(folder, parent = '') {
  return Object.entries(folder.files ?? {})
    .filter(([, entry]) => entry.files)
    .flatMap(([name, entry]) => [
      `${parent}/${name}`,
      ...archiveFolders(entry, `${parent}/${name}`),
    ]);
}

/** @param {string} app */
function diskFolders(app) {
  return readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(entry.parentPath, entry.name).replaceAll(path.sep, '/'));
}

/**
 * The package a folder is the root of: `@scope/name` or `name`, at any depth.
 *
 * @param {string} folder
 */
function packageName(folder) {
  const [name = '', scope = ''] = folder.split('/').reverse();
  return scope.startsWith('@') ? `${scope}/${name}` : name;
}

/** @param {string} name */
function isForbidden(name) {
  return FORBIDDEN.some((entry) => name === entry || name.startsWith(`${entry}-`));
}

/**
 * The forbidden parts found in `<package>/resources/app`; empty when it may be shipped.
 *
 * @param {string} app
 */
export function forbiddenParts(app) {
  const archive = path.join(app, 'node_modules.asar');
  const folders = [
    ...(existsSync(archive) ? archiveFolders(readAsarHeader(archive)) : []),
    ...diskFolders(app),
  ];
  const found = folders.map(packageName).filter(isForbidden);
  if (existsSync(path.join(app, 'extensions/copilot'))) found.push('extensions/copilot');
  // Upstream's installer script adds its Copilot pages when this file exists.
  if (existsSync(path.join(app, '../../bin/copilot-shim/copilot.exe'))) found.push('copilot.exe');
  return [...new Set(found)].sort();
}
