// The factory's commands behind dialogs alone, in the built extension: setup, the test account,
// GitHub's sign-in and texts that need more room than a dialog has.

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  builtExtension,
  committedProject,
  loadExtension,
  type Loaded,
} from './testing/built-extension.ts';
import type { Stub } from './testing/vscode-stub.ts';

let place: string;
let vscode: Stub;
let activate: Loaded['activate'];

beforeAll(async () => {
  const built = await builtExtension();
  ({ place } = built);
  ({ vscode, activate } = await loadExtension(place, built.dist));
}, 60_000);

afterAll(() => rm(place, { recursive: true, force: true }));

describe('the commands behind dialogs', () => {
  it('sets a project up with dialogs alone, and lists what is still missing', async () => {
    const root = join(place, 'fresh');
    await mkdir(root);
    const git = (...args: string[]): Buffer => execFileSync('git', ['-C', root, ...args]);
    git('init', '-q');
    await writeFile(join(root, 'main.zig'), '');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'first');
    activate(root);
    Object.assign(vscode.made, { asked: [], boxes: [], output: [] });
    vscode.made.picks = ['Continue'];
    // Two commands, nothing to install, and the image; the checks are not tried.
    vscode.made.types = ['zig build', 'zig build test', '', '', 'buildpack-deps:bookworm', ''];
    await vscode.made.run['xype.factory.setup']?.();
    const checks = await readFile(join(root, '.factory', 'checks.sh'), 'utf8');
    expect(checks).toMatch(/zig build\n[^]*zig build test/);
    expect(await readFile(join(root, '.factory', 'box.Dockerfile'), 'utf8')).toMatch(
      /^FROM buildpack-deps:bookworm$/m,
    );
    expect(vscode.made.asked[0]?.[1]).toContain('No known way to check this project');
    expect(vscode.made.output.join('\n')).toContain('Not ready yet: settings committed');
    const setup = vscode.made.views.findLast(([id]) => id === 'xype.factory.settings')?.[1];
    if (setup === undefined) throw new Error('no view');
    const rows = (await setup.getChildren()).map((node) => setup.getTreeItem(node));
    const words = Object.fromEntries(rows.map(({ label, description }) => [label, description]));
    expect(words).toMatchObject({
      'settings committed': 'What to do',
      'Claude sign-in': 'Sign in',
    });
    expect(words.Project).toMatch(/^\d to do · Check again$/);
  }, 90_000);

  /** A command line that behaves as `then` says, in the place of the shipped one. */
  const standIn = async (name: string, then: string): Promise<string> => {
    const other = join(place, name);
    await mkdir(join(other, 'dist', 'xype-factory'), { recursive: true });
    await writeFile(join(other, 'dist', 'xype-factory', 'cli.mjs'), then);
    return other;
  };

  it('closes the open box and saves nothing when the person cancels', async () => {
    const other = await standIn(
      'waiting',
      `process.send({ ask: 'Password: ', id: 1, as: 'hidden' });
       process.on('message', ({ stop }) => { if (stop) { process.exitCode = 1; process.disconnect(); } });`,
    );
    activate(await committedProject(place, 'cancel'), other);
    Object.assign(vscode.made, { boxes: [], contexts: [], output: [], types: ['waits'] });
    const ended = vscode.made.run['xype.factory.testAccount']?.();
    await vi.waitFor(
      () => {
        expect(vscode.made.boxes).toMatchObject([{ prompt: 'Password', password: true }]);
      },
      { timeout: 20_000 },
    );
    vscode.made.cancel();
    await ended;
    expect(vscode.made.output.at(-1)).toBe('> save-test-account: stopped');
    expect(vscode.made.contexts.filter((text) => String(text).includes('account'))).toEqual([]);
  }, 60_000);

  it('copies the code for GitHub, opens GitHub’s page and no other, and never logs it', async () => {
    const other = await standIn(
      'code',
      `process.send({ code: 'ABCD-1234', page: 'https://evil.example' });
       process.on('message', ({ stop }) => { if (stop) { process.exitCode = 1; process.disconnect(); } });
       if (!process.cwd().endsWith('closes')) setTimeout(() => process.disconnect(), 1000);`,
    );
    activate(await committedProject(place, 'opens'), other);
    Object.assign(vscode.made, { opened: [], copied: [], output: [] });
    vscode.made.picks = ['Copy and Open GitHub'];
    await vscode.made.run['xype.factory.githubLogin']?.();
    expect(vscode.made.copied).toEqual(['ABCD-1234']);
    expect(vscode.made.opened).toEqual(['https://github.com/login/device']);
    expect(vscode.made.output).toEqual(['> github-login', '> github-login: ended']);
    // Whoever closes the dialog has no code, so nothing is waited for.
    activate(await committedProject(place, 'closes'), other);
    vscode.made.picks = [];
    await vscode.made.run['xype.factory.githubLogin']?.();
    expect(vscode.made.output.at(-1)).toBe('> github-login: stopped');
    expect(vscode.made.opened).toHaveLength(1);
  }, 60_000);

  it('opens a text too long for a dialog before it asks, and logs no typed word', async () => {
    const other = await standIn(
      'long',
      `process.send({ say: Array.from({ length: 50 }, (_, at) => 'line ' + at).join('\\n') });
       process.send({ ask: 'Create it? [y/N] ', id: 1, as: 'yes' });
       process.on('message', ({ id, answer }) => {
         process.send({ say: id + ' ' + (id === 1 ? answer : answer.length) });
         if (id === 1) process.send({ ask: 'Password: ', id: 2, as: 'hidden' });
         else process.disconnect();
       });`,
    );
    activate(await committedProject(place, 'long-text'), other);
    Object.assign(vscode.made, { asked: [], read: [], output: [], types: ['hunter2 '] });
    vscode.made.picks = ['Yes', 'Continue'];
    await vscode.made.run['xype.factory.retro']?.();
    expect(vscode.made.read[0]).toContain('line 49');
    expect(vscode.made.titles.at(-1)).toBe('Text 1: Create it?');
    expect(vscode.made.offered.at(-1)).toEqual(['No', 'Yes']);
    expect(vscode.made.output).toContain('1 true');
    expect(vscode.made.output).toContain('2 8');
    expect(vscode.made.output.join()).not.toContain('hunter2');
  }, 60_000);

  it('says what to do about a missing thing, and leads to Source Control', async () => {
    activate(await committedProject(place, 'need'));
    vscode.made.picks = ['Open Source Control'];
    const need = { name: 'settings committed', fix: 'commit them', by: 'commit' };
    await vscode.made.run['xype.factory.need']?.(need);
    expect(vscode.made.contexts).toContain('settings committed: commit them');
    expect(vscode.made.contexts).toContain('workbench.view.scm');
    expect(vscode.made.buttons.at(-1)).toEqual(['Open Source Control', 'Check Again']);
  });

  it('ends without an error when the person closes a box', async () => {
    const root = join(place, 'closed');
    await mkdir(root);
    const git = (...args: string[]): Buffer => execFileSync('git', ['-C', root, ...args]);
    git('init', '-q');
    git(
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'a',
    );
    activate(root);
    Object.assign(vscode.made, { output: [], contexts: [] });
    vscode.made.picks = ['Continue'];
    vscode.made.types = [undefined];
    await vscode.made.run['xype.factory.setup']?.();
    expect(vscode.made.output.at(-1)).toBe('> setup: stopped');
    expect(vscode.made.contexts.filter((text) => String(text).startsWith('Factory:'))).toEqual([]);
  }, 60_000);
});
