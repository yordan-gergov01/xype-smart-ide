// The built extension on its own, in a folder outside the repository: what the installed
// IDE gets. A file the build forgot, or code that only works in the checkout, fails here.

import { execFile, execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { dashboardPage } from '@/dashboard/page.ts';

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

  it('brings a stage guard that works and gives agents no shell', async () => {
    const hook = join(dist, 'xype-factory', 'hooks', 'stage-guard.mjs');
    const ask = (tool: string, input: object): Promise<Ended> =>
      node([hook, '--worktree', place], JSON.stringify({ tool_name: tool, tool_input: input }));
    expect((await ask('Read', { file_path: 'a.ts' })).code).toBe(0);
    expect((await ask('mcp__box__run', { name: 'test' })).code).toBe(0);
    expect((await ask('Bash', { command: 'npm test' })).code).toBe(2);
  });

  it('brings the box server, which answers with the commands of the project', async () => {
    const order = {
      docker: { file: join(place, 'no-docker'), engine: 'unix:///none', config: place },
      box: { name: 'none', label: 'none' },
      worktree: place,
      commands: [['test', { run: 'x', dir: '', args: true, network: false, about: '' }]],
      hosts: [],
      installFile: '/x',
      installed: true,
      policy: join(dist, 'xype-factory', 'hooks', 'stage-guard-policy.mjs'),
    };
    const text = Buffer.from(JSON.stringify(order)).toString('base64');
    const list = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`;
    const { code, out } = await node([join(dist, 'xype-factory', 'server.ts'), text], list);
    expect(code).toBe(0);
    expect(out).toContain('"enum":["list","show","search","remove","move","test","install"]');
  });

  it("brings the dashboard's page in the form the tab expects", async () => {
    const html = await readFile(join(dist, 'dashboard', 'index.html'), 'utf8');
    const files: string[] = [];
    const addressOf = (file: string): string => {
      files.push(file);
      return `https://ide.example/${file}`;
    };
    dashboardPage(html, { cspSource: 'https://ide.example', addressOf });
    expect(files.map((file) => extname(file)).toSorted()).toEqual(['.css', '.js', '.png']);
    for (const file of files) await access(join(dist, 'dashboard', file));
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

/** A project whose factory settings are committed, as setup leaves it. */
async function committedProject(name: string): Promise<string> {
  const root = join(place, name);
  await mkdir(root);
  await node([join(dist, 'xype-factory', 'cli.mjs'), 'init', '--root', root]);
  const git = (...args: string[]): Buffer => execFileSync('git', ['-C', root, ...args]);
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'chore: set up');
  return root;
}

/** Enough of `vscode` to activate; it records what the extension registers. */
const VSCODE_STUB = `
const made = { asked: [], output: [], commands: [], views: [], contexts: [], panels: [], run: {}, settings: {}, changed: [], opened: [], picks: [], offered: [], typed: '' };
const panel = () => {
  const on = { gone: [], heard: [] };
  return {
    on, posted: [], visible: true, reveals: 0,
    reveal() { this.reveals += 1; },
    dispose() { const gone = on.gone.splice(0); this.gone = true; for (const tell of gone) tell(); },
    onDidDispose: (tell) => { on.gone.push(tell); }, onDidChangeViewState: (tell) => { on.seen = tell; },
    webview: {
      html: '', cspSource: 'https://ide.example',
      asWebviewUri: ({ fsPath }) => 'https://ide.example/' + fsPath.split(/[\\\\/]/).slice(-2).join('/'),
      postMessage(message) { on.posted?.(message); },
      onDidReceiveMessage: (tell) => { on.heard.push(tell); return new Disposable(); },
    },
  };
};
class EventEmitter { event = () => new Disposable(); fire() {} dispose() {} }
class Disposable { dispose() {} }
const watcher = () => ({ onDidChange: () => {}, onDidCreate: () => {}, onDidDelete: () => {}, dispose() {} });
module.exports = {
  made, EventEmitter, Disposable,
  env: { remoteName: undefined, openExternal: async ({ address }) => { made.opened.push(address); } },
  Uri: { file: (fsPath) => ({ fsPath }), parse: (address) => ({ address }) },
  ViewColumn: { Active: -1 },
  RelativePattern: class {},
  TreeItem: class { constructor(label) { this.label = label; } },
  ThemeIcon: class {},
  ProgressLocation: { Window: 10, Notification: 15 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  window: {
    createTreeView: (id, options) => { made.views.push([id, options.treeDataProvider]); return new Disposable(); },
    createWebviewPanel: () => { made.panels.push(panel()); return made.panels.at(-1); },
    onDidCloseTerminal: () => new Disposable(),
    createOutputChannel: () => ({ appendLine: (text) => { made.output.push(text); }, dispose() {} }),
    onDidChangeWindowState: () => new Disposable(),
    withProgress: (options, work) => work(),
    setStatusBarMessage: () => new Disposable(),
    showInputBox: async () => made.typed,
    showQuickPick: async (given) => { const items = await given; made.offered.push(items.map(({ label }) => label)); const pick = made.picks.shift(); return items.find(({ label }) => label === pick); },
    showWarningMessage: async (text, { detail }, yes) => { made.asked.push([text, detail]); return made.picks.shift() === yes ? yes : undefined; },
    showInformationMessage: async (text) => { made.contexts.push(text); },
    showErrorMessage: (text) => { made.contexts.push(text); },
  },
  workspace: {
    onDidChangeConfiguration: (tell) => { made.changed.push(tell); return new Disposable(); },
    getConfiguration: () => ({ get: (name, other) => made.settings[name] ?? other }),
    workspaceFolders: undefined,
    createFileSystemWatcher: watcher,
    registerTextDocumentContentProvider: () => new Disposable(),
  },
  commands: {
    registerCommand: (id, run) => { made.commands.push(id); made.run[id] = run; return new Disposable(); },
    executeCommand: async (...args) => { made.contexts.push(args.at(-1)); },
  },
};
`;

interface Panel {
  readonly on: {
    readonly heard: ((message: unknown) => void)[];
    posted?: (message: unknown) => void;
    seen?: (change: unknown) => void;
  };
  readonly webview: { readonly html: string };
  readonly reveals: number;
  readonly gone?: boolean;
  dispose(): void;
}
interface Stub {
  made: {
    /** Every question with what stands below it. */
    asked: [string, string][];
    /** What the factory's commands said. */
    output: string[];
    commands: string[];
    views: [string, Tree][];
    contexts: unknown[];
    panels: Panel[];
    run: Record<string, (of?: unknown) => Promise<unknown>>;
    settings: Record<string, string>;
    changed: ((change: unknown) => void)[];
    opened: string[];
    /** The labels the person clicks, in order, and what every list offered. */
    picks: string[];
    offered: string[][];
    /** What the person writes in an input box. */
    typed: string;
  };
  env: { remoteName: string | undefined };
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

  // No test may start the real `claude`; with this address none is found.
  beforeAll(() => {
    process.env.XYPE_CLAUDE_PATH = join(place, 'no-claude.exe');
    process.env.XYPE_HOME = join(place, 'home');
  });

  const remembered = new Map<string, unknown>();
  const activate = (folder: string | undefined, extensionPath = place): Tree => {
    vscode.workspace.workspaceFolders =
      folder === undefined ? undefined : [{ uri: { scheme: 'file', fsPath: folder } }];
    const secrets = { get: () => Promise.resolve(undefined) };
    const globalState = {
      get: (name: string) => remembered.get(name),
      update: (name: string, value: unknown) => Promise.resolve(void remembered.set(name, value)),
    };
    extension.activate({ subscriptions: [], extensionPath, secrets, globalState });
    const tree = vscode.made.views.at(-1)?.[1];
    if (tree === undefined) throw new Error('no view');
    return tree;
  };

  it('starts without a project and in one the factory does not know', async () => {
    expect(await activate(undefined).getChildren()).toEqual([]);
    expect(vscode.made.commands).toEqual([
      'xype.dashboard.open',
      'xype.factory.unfinished',
      'xype.factory.claude',
      'xype.factory.account',
      'xype.factory.login',
      'xype.factory.refresh',
    ]);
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
    const unfinished = vscode.made.run['xype.factory.unfinished'];
    expect(await unfinished?.(root)).toMatchObject({ jobs: [{ id: 'issue-5' }] });
    expect(await unfinished?.(place)).toMatchObject({ jobs: [] });
    expect(tree.getTreeItem(job)).toMatchObject({ label: 'issue-5', description: 'intake' });
    await writeFile(join(root, '.factory', 'jobs', 'issue-5', 'job.json'), '{}');
    const [broken] = await tree.getChildren();
    expect(tree.getTreeItem(broken).label).toBe('The jobs cannot be read');
    expect(tree.getTreeItem(broken).description).toContain('job.json');
  });

  it('runs a job in a program of its own, without a terminal, and says why it ended', async () => {
    const root = await committedProject('run');
    const { FsJobStore, Spine, systemClock } = await import('factory-spine');
    await new Spine(new FsJobStore(root), systemClock).create(5);
    activate(root);
    vscode.made.output = [];
    await vscode.made.run['xype.factory.run']?.('issue-5');
    await vi.waitFor(
      () => {
        expect(vscode.made.output.at(-1)).toBe('> run issue-5: failed');
      },
      { timeout: 20_000 },
    );
    expect(vscode.made.output[0]).toBe('> run issue-5');
    expect(vscode.made.contexts.at(-1)).toContain('claude was not found');
  }, 60_000);

  it('stops a run of this window from the job’s page, and starts none twice', async () => {
    const root = await committedProject('stop');
    const { FsJobStore, JobFolder, Spine, systemClock } = await import('factory-spine');
    await new Spine(new FsJobStore(root), systemClock).create(5);
    const lock = new JobFolder(root).path('issue-5', 'run.lock');
    // Asks, holds the job's lock as a run does, and gives it back when it is stopped.
    const other = join(place, 'other');
    await mkdir(join(other, 'dist', 'xype-factory'), { recursive: true });
    await writeFile(
      join(other, 'dist', 'xype-factory', 'cli.mjs'),
      `import { rmSync, writeFileSync } from 'node:fs';
      const lock = ${JSON.stringify(lock)};
      process.send({ say: 'the plan' });
      process.send({ ask: 'Run it? [y/N] ', id: 1 });
      process.on('message', ({ answer, stop }) => {
        if (answer) { writeFileSync(lock, process.pid + '\\n'); process.send({ say: 'working' }); }
        if (stop) { rmSync(lock); process.exitCode = 1; process.disconnect(); }
      });`,
    );
    activate(root, other);
    vscode.made.output = [];
    vscode.made.panels = [];
    vscode.made.picks = ['Run'];
    const said = (text: string): Promise<void> =>
      vi.waitFor(
        () => {
          expect(vscode.made.output.at(-1)).toBe(text);
        },
        { timeout: 20_000 },
      );
    const press = async (name: string): Promise<unknown> =>
      vscode.made.run[`xype.factory.${name}`]?.('issue-5');
    await press('run');
    await said('working');
    expect(vscode.made.asked.at(-1)).toEqual(['Run it?', 'the plan']);
    await press('run');
    expect(vscode.made.contexts.at(-1)).toContain('runs already');
    await press('open');
    const [panel] = vscode.made.panels;
    if (panel === undefined) throw new Error('no page');
    expect(panel.webview.html).toContain('data-action="stop"');
    const [, page] = /data-page="(\w+)"/.exec(panel.webview.html) ?? [];
    // A click into the page is no reason to draw it anew; a tab that was hidden is drawn.
    const { html } = panel.webview;
    panel.on.seen?.({ webviewPanel: { visible: true } });
    await new Promise((done) => setTimeout(done, 300));
    expect(panel.webview.html).toBe(html);
    const before = vscode.made.contexts.length;
    for (const tell of panel.on.heard) tell({ page, action: 'stop' });
    await said('> run issue-5: stopped');
    // What the person asked for is no error.
    expect(vscode.made.contexts).toHaveLength(before);
  }, 60_000);

  describe('the setup view', () => {
    const setupRows = async (): Promise<Record<string, string>> => {
      const setup = vscode.made.views.findLast(([id]) => id === 'xype.factory.settings')?.[1];
      if (setup === undefined) throw new Error('no view');
      const nodes = await setup.getChildren();
      const all = [
        ...nodes,
        ...(await Promise.all(nodes.map((at) => setup.getChildren(at)))).flat(),
      ];
      const items = all.map((node) => setup.getTreeItem(node));
      return Object.fromEntries(items.map(({ label, description }) => [label, description]));
    };

    it('tells what is missing before a project is open, and leads there', async () => {
      activate(undefined);
      expect(await vscode.made.run['xype.factory.claude']?.()).toMatchObject({
        short: 'Claude Code was not found',
        action: 'Install',
      });
      expect(await setupRows()).toEqual({
        Claude: 'Claude Code was not found · Install',
        Project: 'No folder is open · Open one',
      });
      await vscode.made.run['xype.factory.account']?.();
      expect(vscode.made.opened).toEqual(['https://code.claude.com/docs/en/setup']);
    });

    it('shows the model of every step and lets the person choose another', async () => {
      const root = await committedProject('models');
      activate(root);
      expect(await setupRows()).toMatchObject({
        Project: 'Set up',
        Models: 'Sonnet 5.6, Opus 5.6',
        Build: 'Opus 5.6',
      });
      // Without a Claude Code there is no list, and no name comes from this repository.
      vscode.made.picks = ['Another model…'];
      vscode.made.typed = ' claude-haiku-5-5 ';
      await vscode.made.run['xype.factory.models']?.('build');
      expect(await setupRows()).toMatchObject({ Build: 'Haiku 5.5 · your choice' });
      expect(vscode.made.offered.at(-1)).toEqual([
        'The project’s model',
        'Opus 5.6',
        'Another model…',
      ]);
      vscode.made.picks = ['All steps', 'Another model…'];
      vscode.made.typed = 'claude-opus-5-6';
      await vscode.made.run['xype.factory.models']?.();
      expect(await setupRows()).toMatchObject({ Models: 'Opus 5.6' });
      vscode.made.picks = [];
      await vscode.made.run['xype.factory.models']?.('build');
      expect(vscode.made.offered.at(-1)).toContain('Another model…');

      await vscode.made.run['xype.factory.resetModels']?.();
      expect(await setupRows()).toMatchObject({ Build: 'Opus 5.6', Review: 'Sonnet 5.6' });
    }, 60_000);
  });

  describe("the dashboard's tab", () => {
    const open = (): Promise<unknown> =>
      vscode.made.run['xype.dashboard.open']?.() ?? Promise.reject(new Error('no command'));
    beforeEach(() => {
      activate(undefined);
      vscode.made.panels = [];
      vscode.made.settings = { url: 'https://hub.example' };
    });

    it('is one per window, and tells a new page whether there is a session', async () => {
      await open();
      await open();
      expect(vscode.made.panels.map(({ reveals }) => reveals)).toEqual([1]);
      const [panel] = vscode.made.panels;
      expect(panel?.webview.html).toContain('https://ide.example/assets/');
      const said = new Promise((done) => {
        if (panel !== undefined) panel.on.posted = done;
      });
      for (const tell of panel?.on.heard ?? []) tell({ kind: 'hello' });
      expect(await said).toEqual({ kind: 'session', signedIn: false });
    });

    it('stays empty when it was closed while it loaded, and opens again', async () => {
      const opening = open();
      vscode.made.panels[0]?.dispose();
      await opening;
      expect(vscode.made.panels[0]?.webview.html).toBe('');
      await open();
      expect(vscode.made.panels[1]?.webview.html).not.toBe('');
    });

    it('closes when the settings name another hub', async () => {
      await open();
      const affectsConfiguration = (name: string): boolean => name === 'xype.hub';
      for (const tell of vscode.made.changed) tell({ affectsConfiguration });
      expect(vscode.made.panels[0]?.gone).toBe(true);
    });

    it('does not open without an address, with a bad one or in a remote window', async () => {
      vscode.made.settings = {};
      await open();
      expect(vscode.made.contexts.at(-1)).toContain('Set the address');
      vscode.made.settings = { url: 'http://hub.example' };
      await open();
      expect(vscode.made.contexts.at(-1)).toContain('xype.hub.url');
      vscode.made.settings = { url: 'https://hub.example' };
      vscode.env.remoteName = 'dev-container';
      await open();
      vscode.env.remoteName = undefined;
      expect(vscode.made.contexts.at(-1)).toContain('on this computer');
      expect(vscode.made.panels).toEqual([]);
    });
  });
});
