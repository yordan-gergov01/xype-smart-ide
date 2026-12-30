// The extension as the installed IDE gets it, built into a folder outside the repository.

import { execFile, execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { VSCODE_STUB, type Stub, type Tree } from './vscode-stub.ts';

const BUILD = fileURLToPath(new URL('../../../scripts/build-extension.mjs', import.meta.url));

export interface Ended {
  readonly code: number;
  readonly out: string;
}

export function node(
  args: readonly string[],
  input = '',
  env: NodeJS.ProcessEnv = process.env,
): Promise<Ended> {
  return new Promise((done) => {
    const options = { windowsHide: true, env };
    const child = execFile(process.execPath, args, options, (error, out, err) => {
      done({ code: error === null ? 0 : Number(error.code), out: `${out}${err}` });
    });
    child.stdin?.end(input);
  });
}

export async function builtExtension(): Promise<{ place: string; dist: string }> {
  const place = await mkdtemp(join(tmpdir(), 'xype-bundle-'));
  const dist = join(place, 'dist');
  // The tests' own `NODE_ENV` would put the development build of React into the page.
  const env = { ...process.env, NODE_ENV: 'production' };
  const { code, out } = await node([BUILD, dist], '', env);
  if (code !== 0 || out !== '') throw new Error(`the build failed: ${out}`);
  return { place, dist };
}

const cliOf = (at: string): string => join(at, 'dist', 'xype-factory', 'cli.mjs');

/** A project whose factory settings are committed, as setup leaves it. */
export async function committedProject(place: string, name: string): Promise<string> {
  const root = join(place, name);
  await mkdir(root);
  await node([cliOf(place), 'init', '--root', root]);
  const git = (...args: string[]): Buffer => execFileSync('git', ['-C', root, ...args]);
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'chore: set up');
  return root;
}

export interface Loaded {
  readonly vscode: Stub;
  /** Opens a window on the folder; resolves to the Jobs view. */
  readonly activate: (folder: string | undefined, extensionPath?: string) => Tree;
}

/** The extension with a stand-in for `vscode`, and without a Claude Code on this machine. */
export async function loadExtension(place: string, dist: string): Promise<Loaded> {
  await mkdir(join(place, 'node_modules', 'vscode'), { recursive: true });
  await writeFile(join(place, 'node_modules', 'vscode', 'index.js'), VSCODE_STUB);
  const require = createRequire(join(dist, 'extension.cjs'));
  const vscode = require('vscode') as Stub;
  const extension = require('./extension.cjs') as { activate(context: unknown): void };
  // No test may start the real `claude`; with this address none is found.
  process.env.XYPE_CLAUDE_PATH = join(place, 'no-claude.exe');
  process.env.XYPE_HOME = join(place, 'home');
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
  return { vscode, activate };
}
