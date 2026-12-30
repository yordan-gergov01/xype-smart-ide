// Checks that the factory's command line works as installed, then starts the installed IDE
// with an empty profile and checks that it is XYPE Factory with its extensions active and the
// Factory first in the activity bar:
//   node fork/scripts/smoke.mjs --app <install folder> --out <folder for logs>

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { FORK, REPO, log, readJson } from './cli.mjs';
import { activationProblems, activityBarProblems } from './smoke-log.mjs';

const TIMEOUT_MS = 120_000;
const POLL_MS = 2_000;
// Time for the home page and the theme to paint before the screenshot.
const PAINT_MS = 8_000;

/** @param {string} folder */
function readHostLog(folder) {
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' });
  const name = files.find((file) => path.basename(file) === 'exthost.log');
  return name ? readFileSync(path.join(folder, name), 'utf8') : '';
}

/**
 * @param {string} logs
 * @param {readonly string[]} expected
 */
async function waitForExtensions(logs, expected) {
  const deadline = Date.now() + TIMEOUT_MS;
  let problems = [...expected];
  while (Date.now() < deadline) {
    problems = activationProblems(readHostLog(logs), expected);
    if (problems.length === 0) return;
    await sleep(POLL_MS);
  }
  throw new Error(`After ${String(TIMEOUT_MS / 1000)} s: ${problems.join(', ')}`);
}

/**
 * The factory's command line as the panel starts it: with the Node.js in the package.
 *
 * @param {string} app
 * @param {string} project
 */
function checkFactory(app, project) {
  const dist = path.join(app, 'resources/app/extensions/xype-ai/dist');
  mkdirSync(project, { recursive: true });
  const cli = path.join(dist, 'xype-factory/cli.mjs');
  const result = spawnSync(path.join(dist, 'node/node.exe'), [cli, 'init', '--root', project]);
  if (result.status !== 0)
    throw new Error(`xype-factory init: ${String(result.error ?? result.stderr)}`);
}

/**
 * The activity bar as the IDE stored it in the profile.
 *
 * @param {string} profile
 */
function storedActivityBar(profile) {
  const file = path.join(profile, 'User/globalStorage/state.vscdb');
  const state = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    const row = state
      .prepare('SELECT value FROM ItemTable WHERE key = ?')
      .get('workbench.activity.pinnedViewlets2');
    return row === undefined ? undefined : String(row['value']);
  } finally {
    state.close();
  }
}

/** @param {string} file */
function screenshot(file) {
  const script = path.join(FORK, 'scripts/screenshot.ps1');
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-File', file];
  const result = spawnSync('powershell.exe', args, { stdio: 'inherit' });
  // A runner without a desktop session cannot take one; the log checks decide.
  if (result.status !== 0) log('No screenshot.');
}

const { values } = parseArgs({ options: { app: { type: 'string' }, out: { type: 'string' } } });
if (!values.app || !values.out) throw new Error('Pass --app <folder> and --out <folder>.');
const { nameLong, nameShort } = readJson(path.join(FORK, 'product.json'));
const installed = readJson(path.join(values.app, 'resources/app/product.json'));
if (installed.nameLong !== nameLong) throw new Error(`Installed: ${installed.nameLong}`);

const out = path.resolve(values.out);
const logs = path.join(out, 'logs');
mkdirSync(logs, { recursive: true });
/** @type {string[]} */
const sources = readJson(path.join(FORK, 'extensions.json'));
const expected = sources.map((source) => {
  const manifest = readJson(path.join(REPO, source, 'package.json'));
  return `${manifest.publisher}.${manifest.name}`;
});

checkFactory(values.app, path.join(out, 'project'));
const ide = spawn(
  path.join(values.app, `${nameShort}.exe`),
  ['--user-data-dir', path.join(out, 'profile'), '--logsPath', logs, '--new-window'],
  { stdio: 'ignore' },
);
try {
  await waitForExtensions(logs, expected);
  await sleep(PAINT_MS);
  screenshot(path.join(out, 'home.png'));
  // Activation is logged before it runs, so a failure shows up only now.
  const late = [
    ...activationProblems(readHostLog(logs), expected),
    ...activityBarProblems(storedActivityBar(path.join(out, 'profile'))),
  ];
  if (late.length > 0) throw new Error(late.join(', '));
  if (ide.exitCode !== null) throw new Error(`The IDE ended with ${String(ide.exitCode)}`);
  log(`${nameLong} runs; active: ${expected.join(', ')}`);
} finally {
  spawnSync('taskkill.exe', ['/pid', String(ide.pid), '/t', '/f'], { stdio: 'ignore' });
}
