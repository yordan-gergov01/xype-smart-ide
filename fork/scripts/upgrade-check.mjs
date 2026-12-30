// Checks on a CI runner that the installer takes over from "XYPE IDE" (ADR-0063):
//   node fork/scripts/upgrade-check.mjs --blocked --installer <exe> --app <folder> --log <file>
//     leaves what the old program leaves, holds one of its folders open, installs, and
//     expects that nothing was installed and nothing moved
//   node fork/scripts/upgrade-check.mjs --verify --app <folder>
//     after an installation: everything is under the new name and nothing under the old one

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
  const uninstall = `${UNINSTALL}\\${product.win32x64UserAppId.slice(1)}_is1`;
  const written = [
    ...OLD_KEYS.map((key) => reg('add', key, '/f')),
    reg('add', ...OLD_VALUE, '/f'),
    // What makes Setup see an upgrade and offer the old Start menu folder again.
    reg('add', uninstall, '/v', 'Inno Setup: App Path', '/d', app, '/f'),
    reg('add', uninstall, '/v', 'Inno Setup: Icon Group', '/d', OLD_GROUP, '/f'),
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

/** @param {string} app */
function verify(app) {
  const lost = folders.filter(({ from, to }) => {
    const file = path.join(to, MARK);
    return !existsSync(file) || readFileSync(file, 'utf8') !== path.basename(from);
  });
  const left = [
    ...[...folders.map(({ from }) => from), ...oldFiles(app), path.join(menu, OLD_GROUP)].filter(
      (file) => existsSync(file),
    ),
    ...OLD_KEYS.filter((key) => reg('query', key)),
    ...(reg('query', ...OLD_VALUE) ? ['XYPEIDE.ts in .ts'] : []),
  ];
  const shortcut = path.join(menu, product.nameLong, `${product.nameLong}.lnk`);
  if (!existsSync(shortcut)) throw new Error(`No ${shortcut}`);
  if (lost.length > 0) throw new Error(`Not moved: ${lost.map(({ to }) => to).join(', ')}`);
  if (left.length > 0) throw new Error(`Still there: ${left.join(', ')}`);
  log(`${product.nameLong} took over the old settings; nothing of the old name is left.`);
}

const { values } = parseArgs({
  options: {
    blocked: { type: 'boolean', default: false },
    verify: { type: 'boolean', default: false },
    installer: { type: 'string' },
    app: { type: 'string' },
    log: { type: 'string' },
  },
});
// It writes to the profile and the registry of whoever runs it.
if (!process.env['GITHUB_ACTIONS']) throw new Error('Only for a CI runner.');
if (!values.app || values.blocked === values.verify) {
  throw new Error('Pass --app and either --blocked or --verify.');
}
if (values.verify) verify(values.app);
else if (values.installer && values.log) checkBlocked(values.installer, values.app, values.log);
else throw new Error('Pass --installer <exe> and --log <file>.');
