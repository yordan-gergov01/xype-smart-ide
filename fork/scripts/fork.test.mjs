// Run: node --test fork/scripts/fork.test.mjs   (npm test; also runs in CI)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { bundleExtension, bundleNode } from './bundle.mjs';
import { FORK, REPO, readJson } from './cli.mjs';
import { forbiddenParts } from './package-check.mjs';
import { applyOverlay, assertPrivate } from './product.mjs';
import { RENAMED_FOLDERS, oldNameUses } from './renamed.mjs';
import { activationProblems, activityBarProblems } from './smoke-log.mjs';

const temp = () => mkdtempSync(path.join(tmpdir(), 'xype-fork-'));

/**
 * @param {string} root
 * @param {Record<string, string>} files
 */
function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

test('the overlay replaces, removes and refuses keys upstream does not know', () => {
  const upstream = { nameLong: 'Code - OSS', voiceWsUrl: 'wss://x', licenseName: 'MIT' };
  assert.deepEqual(applyOverlay(upstream, { nameLong: 'XYPE Factory', voiceWsUrl: null }), {
    nameLong: 'XYPE Factory',
    licenseName: 'MIT',
  });
  assert.throws(() => applyOverlay(upstream, { nameLnog: 'x' }), /nameLnog/);
});

test("telemetry, updates and Microsoft's marketplace are refused", () => {
  assert.throws(() => assertPrivate({ aiConfig: { ariaKey: 'x' } }), /aiConfig/);
  assert.throws(() => assertPrivate({ updateUrl: 'https://update' }), /updateUrl/);
  const serviceUrl = 'https://marketplace.visualstudio.com/_apis/public/gallery';
  assert.throws(() => assertPrivate({ extensionsGallery: { serviceUrl } }), /marketplace/);
});

test("the repository's overlay uses Open VSX and its own install identity", () => {
  const overlay = readJson(path.join(FORK, 'product.json'));
  assertPrivate(overlay);
  assert.equal(new URL(overlay.extensionsGallery.serviceUrl).host, 'open-vsx.org');
  const ids = Object.entries(overlay).filter(([key]) => key.endsWith('AppId'));
  assert.equal(new Set(ids.map(([, id]) => id)).size, 4);
  for (const [, id] of ids) assert.match(String(id), /^\{\{[0-9A-F-]{36}\}$/);
});

test('the installer moves the old folders to where the IDE looks for them', () => {
  const overlay = readJson(path.join(FORK, 'product.json'));
  const patch = readFileSync(path.join(FORK, 'patches/06-renamed.patch'), 'utf8');
  const constants = { APPDATA: '{userappdata}', USERPROFILE: '{%USERPROFILE}' };
  for (const { base, from, to } of RENAMED_FOLDERS) {
    const parent = constants[/** @type {keyof typeof constants} */ (base)];
    const names = [from, overlay[to]].map((name) =>
      name.replace('XYPE IDE', '{#OldName}').replace(/^XYPE Factory$/, '{#NameShort}'),
    );
    for (const name of names)
      assert.ok(patch.includes(`ExpandConstant('${parent}\\${name}')`), name);
  }
});

test('the old name is used only where it must be', () => {
  assert.deepEqual(
    oldNameUses(
      new Map([
        ['a.md', 'x\nThe XYPE IDE'],
        ['docs/adr/1.md', 'XYPE IDE'],
      ]),
    ),
    ['a.md:2'],
  );
  assert.deepEqual(
    oldNameUses(new Map([['a.md', 'yordan-gergov01/xype-smart-ide, xype-identity']])),
    [],
  );
  const listed = spawnSync('git', ['grep', '-I', '--name-only', '-i', 'xype.\\{0,7\\}ide'], {
    cwd: REPO,
    encoding: 'utf8',
  });
  assert.equal(listed.status, 0, listed.stderr);
  const files = listed.stdout.trim().split('\n');
  const texts = files.map(
    (file) => /** @type {const} */ ([file, readFileSync(path.join(REPO, file), 'utf8')]),
  );
  assert.deepEqual(oldNameUses(new Map(texts)), []);
});

const manifest = (/** @type {object} */ extra) =>
  JSON.stringify({
    name: 'panel',
    publisher: 'xype',
    main: './dist/extension.cjs',
    files: ['dist'],
    scripts: { build: 'x' },
    ...extra,
  });

test('an extension is copied as its manifest lists it, without development fields', () => {
  const source = write(path.join(temp(), 'panel'), {
    'package.json': manifest({}),
    'dist/extension.cjs': 'x',
    'dist/extension.cjs.map': 'x',
    'src/extension.ts': 'x',
  });
  const target = temp();
  assert.equal(bundleExtension(source, target), 'xype.panel');
  assert.ok(existsSync(path.join(target, 'panel/dist/extension.cjs')));
  assert.ok(!existsSync(path.join(target, 'panel/dist/extension.cjs.map')));
  assert.ok(!existsSync(path.join(target, 'panel/src')));
  assert.equal(readJson(path.join(target, 'panel/package.json')).scripts, undefined);
});

test('an unbuilt extension, or an icon outside "files", stops the bundle', () => {
  const unbuilt = write(path.join(temp(), 'panel'), { 'package.json': manifest({}) });
  assert.throws(() => bundleExtension(unbuilt, temp()), /extension\.cjs/);

  const contributes = { viewsContainers: { activitybar: [{ icon: 'media/factory.svg' }] } };
  const source = write(path.join(temp(), 'panel'), {
    'package.json': manifest({ contributes }),
    'dist/extension.cjs': 'x',
    'media/factory.svg': 'x',
  });
  assert.throws(() => bundleExtension(source, temp()), /factory\.svg/);

  const themes = [{ label: 'Dark', path: './dist/themes/dark.json' }];
  const noTheme = write(path.join(temp(), 'panel'), {
    'package.json': manifest({ contributes: { themes } }),
    'dist/extension.cjs': 'x',
  });
  assert.throws(() => bundleExtension(noTheme, temp()), /dark\.json/);
});

test('Node.js goes next to the command line, with its licence', () => {
  const release = write(temp(), { 'node.exe': 'x', LICENSE: 'MIT' });
  const node = path.join(release, 'node.exe');
  const dist = write(temp(), { 'xype-factory/cli.mjs': 'x' });
  bundleNode(node, dist);
  assert.ok(existsSync(path.join(dist, 'node/node.exe')));
  assert.equal(readFileSync(path.join(dist, 'node/LICENSE'), 'utf8'), 'MIT');
  assert.throws(() => bundleNode(node, temp()), /not built/);
  assert.throws(() => bundleNode(path.join(temp(), 'node.exe'), dist), /LICENSE/);
});

test('parts that may not be shipped are found in the archive and on disk', () => {
  const header = Buffer.from(
    JSON.stringify({
      files: { '@vscode': { files: { 'copilot-api': { files: {} }, spdlog: { files: {} } } } },
    }),
  );
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(header.length, 12);
  const app = write(temp(), {
    'node_modules.asar.unpacked/@github/copilot-sdk-win32-x64/runtime.node': 'x',
    'node_modules/zod/index.js': 'x',
    'extensions/other/node_modules/@github/copilot/index.js': 'x',
    'node_modules.asar': '',
  });
  writeFileSync(path.join(app, 'node_modules.asar'), Buffer.concat([prefix, header]));
  assert.deepEqual(forbiddenParts(app), [
    '@github/copilot',
    '@github/copilot-sdk-win32-x64',
    '@vscode/copilot-api',
  ]);
});

test('the smoke run wants every extension activated and none failed', () => {
  const log = [
    "[info] ExtensionService#_doActivateExtension xype.xype-ai, startup: false, activationEvent: 'x'",
    "[info] ExtensionService#_doActivateExtension xype.xype-home, startup: false, activationEvent: 'x'",
    '[error] Activating extension xype.xype-home failed due to an error:',
  ].join('\n');
  assert.deepEqual(activationProblems(log, ['xype.xype-ai']), []);
  assert.deepEqual(activationProblems(log, ['xype.xype-home', 'xype.other']), [
    'xype.xype-home failed',
    'xype.other not active',
  ]);
});

test('a new profile has the Factory first and no icon of Run and Debug', () => {
  const factory = { id: 'workbench.view.extension.xype-factory', pinned: true };
  const debug = { id: 'workbench.view.debug', pinned: false };
  assert.deepEqual(activityBarProblems(JSON.stringify([factory, debug])), []);
  assert.deepEqual(activityBarProblems(JSON.stringify([{ ...debug, pinned: true }, factory])), [
    'first in the activity bar: workbench.view.debug',
    'Run and Debug is not hidden',
  ]);
  assert.equal(activityBarProblems('[]').length, 2);
  assert.equal(activityBarProblems(undefined).length, 1);
});

test('patches carry a reason and LF line endings', () => {
  const patches = path.join(FORK, 'patches');
  for (const name of readdirSync(patches)) {
    const text = readFileSync(path.join(patches, name), 'utf8');
    assert.ok(!text.includes('\r'), name);
    assert.ok(text.indexOf('diff --git') > 20, name);
  }
});
