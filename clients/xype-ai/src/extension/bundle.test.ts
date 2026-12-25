// The built extension on its own, in a folder outside the repository: what the installed
// IDE gets. A file the build forgot, or code that only works in the checkout, fails here.

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BUILD = fileURLToPath(new URL('../../scripts/build-extension.mjs', import.meta.url));
let place: string;
let dist: string;

interface Ended {
  readonly code: number;
  readonly out: string;
}

function node(args: readonly string[], input = ''): Promise<Ended> {
  return new Promise((done) => {
    const child = execFile(process.execPath, args, { windowsHide: true }, (error, out, err) => {
      done({ code: error === null ? 0 : Number(error.code), out: `${out}${err}` });
    });
    child.stdin?.end(input);
  });
}

beforeAll(async () => {
  place = await mkdtemp(join(tmpdir(), 'xype-bundle-'));
  dist = join(place, 'dist');
  expect(await node([BUILD, dist])).toEqual({ code: 0, out: '' });
}, 60_000);

afterAll(() => rm(place, { recursive: true, force: true }));

describe('the shipped command line', () => {
  it('sets a project up and lists its jobs', async () => {
    const root = join(place, 'project');
    await mkdir(root);
    const cli = join(dist, 'xype-factory', 'cli.mjs');
    expect((await node([cli, 'init', '--root', root])).code).toBe(0);
    expect(await readFile(join(root, '.factory', 'checks.sh'), 'utf8')).toContain('#!');
    expect(await node([cli, 'list', '--root', root])).toEqual({ code: 0, out: '' });
  });

  it('brings a stage guard that works and refuses this command line to agents', async () => {
    const hook = join(dist, 'xype-factory', 'hooks', 'stage-guard.mjs');
    const ask = (command: string): Promise<Ended> =>
      node(
        [hook, '--worktree', place],
        JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
      );
    expect((await ask('npm test')).code).toBe(0);
    const cli = join(dist, 'xype-factory', 'cli.mjs').replaceAll('\\', '/');
    expect((await ask(`node ${cli} approve-spec issue-1`)).code).toBe(2);
  });

  it('brings every file the spine starts by its path', async () => {
    for (const name of [
      'job-object.ps1',
      'launch.ts',
      'credential.ps1',
      'agents/builder.md',
      'agents/shared/project-docs.md',
    ]) {
      expect((await readFile(join(dist, 'xype-factory', name), 'utf8')).length).toBeGreaterThan(0);
    }
  });
});

describe('the browser checks', () => {
  it('start from the shipped files alone and say when the browser does not work', async () => {
    const input = join(place, 'input.json');
    const steps = [{ do: 'open', path: '/' }];
    // Not a browser: the program and its driver still have to load and answer.
    const check = { browser: process.execPath, origin: 'http://127.0.0.1:9', steps, stepMs: 1000 };
    await writeFile(input, JSON.stringify(check));
    const program = join(dist, 'xype-factory', 'browser', 'check.ts');
    const ended = await node([program, input]);
    expect(ended.code).toBe(2);
    expect(ended.out).toContain('"problem":"browser"');
  });
});

/** Enough of `vscode` to activate; it records what the extension registers. */
const VSCODE_STUB = `
const made = { commands: [], views: [], contexts: [] };
class EventEmitter { event = () => new Disposable(); fire() {} dispose() {} }
class Disposable { dispose() {} }
const watcher = () => ({ onDidChange: () => {}, onDidCreate: () => {}, onDidDelete: () => {}, dispose() {} });
module.exports = {
  made, EventEmitter, Disposable,
  RelativePattern: class {},
  TreeItem: class { constructor(label) { this.label = label; } },
  ThemeIcon: class {},
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  window: {
    createTreeView: (id, options) => { made.views.push([id, options.treeDataProvider]); return new Disposable(); },
    showErrorMessage: (text) => { made.contexts.push(text); },
  },
  workspace: {
    workspaceFolders: undefined,
    createFileSystemWatcher: watcher,
    registerTextDocumentContentProvider: () => new Disposable(),
  },
  commands: {
    registerCommand: (id) => { made.commands.push(id); return new Disposable(); },
    executeCommand: async (...args) => { made.contexts.push(args.at(-1)); },
  },
};
`;

interface Stub {
  made: { commands: string[]; views: [string, Tree][]; contexts: unknown[] };
  workspace: { workspaceFolders: unknown };
}
interface Tree {
  getChildren(node?: unknown): Promise<unknown[]>;
  getTreeItem(node: unknown): { label: string; description: string };
}

describe('the extension', () => {
  let vscode: Stub;
  let extension: { activate(context: unknown): void };

  beforeAll(async () => {
    const stub = join(place, 'node_modules', 'vscode', 'index.js');
    await mkdir(join(place, 'node_modules', 'vscode'), { recursive: true });
    await writeFile(stub, VSCODE_STUB);
    const require = createRequire(join(dist, 'extension.cjs'));
    vscode = require('vscode') as Stub;
    extension = require('./extension.cjs') as typeof extension;
  });

  const activate = (folder: string | undefined): Tree => {
    vscode.workspace.workspaceFolders =
      folder === undefined ? undefined : [{ uri: { scheme: 'file', fsPath: folder } }];
    extension.activate({ subscriptions: [], extensionPath: place });
    const tree = vscode.made.views.at(-1)?.[1];
    if (tree === undefined) throw new Error('no view');
    return tree;
  };

  it('starts without a project and in one the factory does not know', async () => {
    expect(await activate(undefined).getChildren()).toEqual([]);
    expect(vscode.made.commands).toEqual([]);
    const root = join(place, 'plain');
    await mkdir(root);
    expect(await activate(root).getChildren()).toEqual([]);
    expect(vscode.made.contexts.at(-1)).toBe('new');
  });

  it('registers every command its manifest names, and shows the jobs', async () => {
    const manifest = JSON.parse(
      await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { contributes: { commands: { command: string }[] } };
    const names = manifest.contributes.commands.map(({ command }) => command);
    vscode.made.commands = [];
    const root = join(place, 'jobs');
    await mkdir(root);
    const tree = activate(root);
    expect(vscode.made.commands.toSorted()).toEqual(names.toSorted());
    expect((await node([join(dist, 'xype-factory', 'cli.mjs'), 'list', '--root', root])).code).toBe(
      0,
    );
    const { FsJobStore, Spine, systemClock } = await import('factory-spine');
    await new Spine(new FsJobStore(root), systemClock).create(5);
    const [group] = await tree.getChildren();
    expect(tree.getTreeItem(group)).toMatchObject({ label: 'Ready to run', description: '1' });
    const [job] = await tree.getChildren(group);
    expect(tree.getTreeItem(job)).toMatchObject({ label: 'issue-5', description: 'intake' });
    await writeFile(join(root, '.factory', 'jobs', 'issue-5', 'job.json'), '{}');
    const [broken] = await tree.getChildren();
    expect(tree.getTreeItem(broken).label).toBe('The jobs cannot be read');
    expect(tree.getTreeItem(broken).description).toContain('job.json');
  });
});
