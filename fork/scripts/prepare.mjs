// Fetches the pinned Code-OSS release and turns it into XYPE Factory's source tree:
//   node fork/scripts/prepare.mjs [--dir <folder>] [--reset]
// The folder (default fork/vscode, git-ignored) is generated: change fork/, not the folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { FORK, REPO, log, readJson, run } from './cli.mjs';
import { applyOverlay } from './product.mjs';

const MARK = path.join(REPO, 'packages/design-tokens/assets/mark.png');
const TOKENS = path.join(REPO, 'packages/design-tokens/src/tokens.json');

/**
 * Fetching by commit makes git check the content against the pin; a moved tag changes nothing.
 *
 * @param {string} dir
 * @param {boolean} reset
 */
function fetchUpstream(dir, reset) {
  const { repository, tag, commit } = readJson(path.join(FORK, 'upstream.json'));
  if (existsSync(path.join(dir, '.git'))) {
    if (!reset) throw new Error(`${dir} exists. Pass --reset to discard its changes.`);
    run('git', ['reset', '--quiet', '--hard'], dir);
  } else {
    mkdirSync(dir, { recursive: true });
    run('git', ['init', '--quiet'], dir);
    run('git', ['remote', 'add', 'origin', repository], dir);
  }
  // Patches and Inno Setup scripts are LF; long paths are common in upstream's tests.
  run('git', ['config', 'core.autocrlf', 'false'], dir);
  run('git', ['config', 'core.eol', 'lf'], dir);
  run('git', ['config', 'core.longpaths', 'true'], dir);
  log(`Fetching Code-OSS ${tag} (${commit})`);
  run('git', ['fetch', '--quiet', '--depth', '1', 'origin', commit], dir);
  run('git', ['checkout', '--quiet', '--force', '--detach', commit], dir);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  if (head.stdout.trim() !== commit) throw new Error(`Expected ${commit}, got ${head.stdout}`);
}

/** @param {string} dir */
function applyPatches(dir) {
  const patches = path.join(FORK, 'patches');
  for (const name of readdirSync(patches).sort()) {
    if (!name.endsWith('.patch')) continue;
    log(`Applying ${name}`);
    run('git', ['apply', '--whitespace=nowarn', path.join(patches, name)], dir);
  }
}

/** @param {string} dir */
function writeProduct(dir) {
  const file = path.join(dir, 'product.json');
  const product = applyOverlay(readJson(file), readJson(path.join(FORK, 'product.json')));
  writeFileSync(file, `${JSON.stringify(product, null, '\t')}\n`);
}

/**
 * The mark as an SVG with the image inside: the site has no vector logo.
 *
 * @param {number} opacity
 */
function markSvg(opacity) {
  const data = readFileSync(MARK).toString('base64');
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">' +
    `<image width="256" height="256" opacity="${String(opacity)}" ` +
    `href="data:image/png;base64,${data}"/></svg>\n`
  );
}

/** @param {string} dir */
function writeBranding(dir) {
  const media = path.join(dir, 'src/vs/workbench/browser');
  const images = [
    ['media/code-icon.svg', 1],
    ['parts/editor/media/letterpress-dark.svg', 0.15],
    ['parts/editor/media/letterpress-light.svg', 0.15],
    ['parts/editor/media/letterpress-hcDark.svg', 0.3],
    ['parts/editor/media/letterpress-hcLight.svg', 0.3],
  ];
  for (const [name, opacity] of images) {
    const file = path.join(media, String(name));
    if (!existsSync(file)) throw new Error(`Upstream moved ${file}`);
    writeFileSync(file, markSvg(Number(opacity)));
  }
  const background = readJson(TOKENS).dark.background;
  const script = path.join(FORK, 'scripts/icons.ps1');
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script];
  run('powershell.exe', [
    ...args,
    ...['-Mark', MARK, '-Background', background],
    ...['-Folder', path.join(dir, 'resources/win32')],
  ]);
}

const { values } = parseArgs({
  options: { dir: { type: 'string' }, reset: { type: 'boolean', default: false } },
});
const dir = path.resolve(values.dir ?? path.join(FORK, 'vscode'));
fetchUpstream(dir, values.reset);
applyPatches(dir);
writeProduct(dir);
writeBranding(dir);
log(`Ready: ${dir}`);
