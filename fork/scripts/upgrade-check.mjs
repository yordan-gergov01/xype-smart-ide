// Checks on a CI runner that the installer takes over from "XYPE IDE" (ADR-0063):
//   node fork/scripts/upgrade-check.mjs --blocked --installer <exe> --app <folder> --log <file>
//     leaves what the old program leaves, holds one of its folders open, installs, and
//     expects that nothing was installed and nothing moved
//   node fork/scripts/upgrade-check.mjs --verify --app <folder>
//     after an installation: everything is under the new name and nothing under the old one
//   node fork/scripts/upgrade-check.mjs --removed --app <folder>
//     after the uninstaller: the program is gone, and the person's folders are still there

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { FORK, log, readJson } from './cli.mjs';
import { RENAMED_FOLDERS } from './renamed.mjs';

const CLASSES = 'HKCU\\Software\\Classes';
const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const MARK = 'kept.txt';
// A group the person chose, not the default one.
const OLD_GROUP = 'My programs';
const product = readJson(path.join(FORK, 'product.json'));

const folders = RENAMED_FOLDERS.map(({ base, from, to }) => {
  const parent = process.env[base];
  if (!parent) throw new Error(`No ${base}`);
  return { from: path.join(parent, from), to: path.join(parent, product[to]) };
});

const menu = path.join(String(process.env['APPDATA']), 'Microsoft/Windows/Start Menu/Programs');

/** @param {string} app */
function oldFiles(app) {
  return [
    path.join(app, 'XYPE IDE.exe'),
    path.join(app, 'bin/xype-ide.cmd'),
    path.join(menu, OLD_GROUP, 'XYPE IDE.lnk'),
  ];
}

const shortcut = path.join(menu, product.nameLong, `${product.nameLong}.lnk`);
const uninstallKey = `${UNINSTALL}\\${product.win32x64UserAppId.slice(1)}_is1`;

const OLD_KEYS = [
  `${CLASSES}\\XYPEIDE.ts`,
  `${CLASSES}\\XYPEIDESourceFile`,
  `${CLASSES}\\xype-ide`,
  `${CLASSES}\\directory\\shell\\XYPEIDE`,
];
const OLD_VALUE = [`${CLASSES}\\.ts\\OpenWithProgids`, '/v', 'XYPEIDE.ts'];

/** @param {readonly string[]} args */
const reg = (...args) => spawnSync('reg.exe', args, { stdio: 'ignore' }).status === 0;

/** @param {string} file */
function writeMark(file) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, path.basename(path.dirname(file)));
}

/** @param {string} app */
function leaveOldProgram(app) {
  for (const { from, to } of folders) {
    if (existsSync(from) || existsSync(to)) throw new Error(`Not a fresh machine: ${from}`);
  }
  for (const { from } of folders) writeMark(path.join(from, MARK));
  for (const file of oldFiles(app)) writeMark(file);
  const written = [
    ...OLD_KEYS.map((key) => reg('add', key, '/f')),
    reg('add', ...OLD_VALUE, '/f'),
    // What makes Setup see an upgrade and offer the old Start menu folder again.
    reg('add', uninstallKey, '/v', 'Inno Setup: App Path', '/d', app, '/f'),
    reg('add', uninstallKey, '/v', 'Inno Setup: Icon Group', '/d', OLD_GROUP, '/f'),
  ];
  if (written.includes(false)) throw new Error('Could not write the registry');
}

/**
 * @param {string} installer
 * @param {string} app
 * @param {string} logFile
 */
function checkBlocked(installer, app, logFile) {
  leaveOldProgram(app);
  // Windows does not rename the working directory of a running program. The last folder, so
  // that the ones before it must come back.
  const held = String(folders.at(-1)?.from);
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { cwd: held });
  try {
    const options = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/MERGETASKS=!runcode'];
    const result = spawnSync(installer, [...options, `/DIR=${app}`, `/LOG=${logFile}`]);
    if (result.error) throw result.error;
    if (result.status === 0) throw new Error('Setup went on without the old settings');
  } finally {
    holder.kill();
  }
  // Setup may also stop for another reason; then this run proves nothing.
  const setupLog = readFileSync(logFile, 'utf8');
  const expected = [`Could not move ${held}`, `Moved back ${String(folders[0]?.from)}`];
  const missing = expected.filter((line) => !setupLog.includes(line));
  if (missing.length > 0) throw new Error(`Not in Setup's log: ${missing.join('; ')}`);
  const problems = [
    ...folders.filter(({ from }) => !existsSync(path.join(from, MARK))).map(({ from }) => from),
    ...folders.filter(({ to }) => existsSync(to)).map(({ to }) => to),
    ...[path.join(app, `${product.nameShort}.exe`)].filter((file) => existsSync(file)),
  ];
  if (problems.length > 0) throw new Error(`A stopped setup changed: ${problems.join(', ')}`);
  log('A setup that cannot move the settings installs nothing.');
}

/** Stops when a folder of the person did not come through with what was in it. */
function checkKept() {
  const lost = folders.filter(({ from, to }) => {
    const file = path.join(to, MARK);
    return !existsSync(file) || readFileSync(file, 'utf8') !== path.basename(from);
  });
  if (lost.length > 0) throw new Error(`Not kept: ${lost.map(({ to }) => to).join(', ')}`);
}

/**
 * What Windows knows of the program: all of it after an installation, nothing after its removal.
 *
 * @param {string} app
 * @returns {Map<string, boolean>}
 */
function tracesOf(app) {
  const bin = path.join(app, 'bin');
  const found = spawnSync('reg.exe', ['query', 'HKCU\\Environment', '/v', 'Path'], {
    encoding: 'utf8',
  });
  if (found.status !== 0) throw new Error('Could not read the PATH');
  const files = [path.join(app, `${product.nameShort}.exe`), path.join(bin, 'xype.cmd'), shortcut];
  return new Map([
    ...files.map((file) => /** @type {const} */ ([file, existsSync(file)])),
    [uninstallKey, reg('query', uninstallKey)],
    [`${bin} in the PATH`, found.stdout.toLowerCase().includes(bin.toLowerCase())],
  ]);
}

/** @param {string} app */
function verify(app) {
  checkKept();
  const left = [
    ...[...folders.map(({ from }) => from), ...oldFiles(app), path.join(menu, OLD_GROUP)].filter(
      (file) => existsSync(file),
    ),
    ...OLD_KEYS.filter((key) => reg('query', key)),
    ...(reg('query', ...OLD_VALUE) ? ['XYPEIDE.ts in .ts'] : []),
  ];
  const missing = [...tracesOf(app)].filter(([, there]) => !there).map(([what]) => what);
  if (missing.length > 0) throw new Error(`Missing: ${missing.join(', ')}`);
  if (left.length > 0) throw new Error(`Still there: ${left.join(', ')}`);
  log(`${product.nameLong} took over the old settings; nothing of the old name is left.`);
}

/** @param {string} app */
function checkRemoved(app) {
  checkKept();
  const left = [...tracesOf(app)].filter(([, there]) => there).map(([what]) => what);
  if (left.length > 0) throw new Error(`Still there: ${left.join(', ')}`);
  log(`${product.nameLong} is gone; the person's settings and extensions are kept.`);
}

const { values } = parseArgs({
  options: {
    blocked: { type: 'boolean', default: false },
    verify: { type: 'boolean', default: false },
    removed: { type: 'boolean', default: false },
    installer: { type: 'string' },
    app: { type: 'string' },
    log: { type: 'string' },
  },
});
// It writes to the profile and the registry of whoever runs it.
if (!process.env['GITHUB_ACTIONS']) throw new Error('Only for a CI runner.');
if (!values.app || [values.blocked, values.verify, values.removed].filter(Boolean).length !== 1) {
  throw new Error('Pass --app and one of --blocked, --verify or --removed.');
}
if (values.verify) verify(values.app);
else if (values.removed) checkRemoved(values.app);
else if (values.installer && values.log) checkBlocked(values.installer, values.app, values.log);
else throw new Error('Pass --installer <exe> and --log <file>.');
