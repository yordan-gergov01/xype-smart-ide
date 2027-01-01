// The view of the reports in the built extension: a report comes in from the clipboard, the
// command line sorts it, and the list shows what a person needs first.

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  builtExtension,
  committedProject,
  loadExtension,
  type Loaded,
} from './testing/built-extension.ts';
import type { Stub, Tree } from './testing/vscode-stub.ts';

let place: string;
let vscode: Stub;
let activate: Loaded['activate'];

beforeAll(async () => {
  const built = await builtExtension();
  ({ place } = built);
  ({ vscode, activate } = await loadExtension(place, built.dist));
}, 60_000);

afterAll(() => rm(place, { recursive: true, force: true }));

const view = (): Tree => {
  const found = vscode.made.views.findLast(([id]) => id === 'xype.factory.reports')?.[1];
  if (found === undefined) throw new Error('no view');
  return found;
};
const rows = async (node?: unknown): Promise<[string, string][]> =>
  (await view().getChildren(node)).map((child) => {
    const { label, description } = view().getTreeItem(child);
    return [label, description];
  });

const said = {
  kind: 'bug',
  fault: 'wrong-result',
  problem: 'It is below zero.',
  verdict: 'real',
  why: 'No lower limit.',
  areas: ['src'],
  questions: [],
};

describe('the reports view', () => {
  it('adds a copied report after a yes, and hands it to the triage', async () => {
    const other = join(place, 'sorts');
    await mkdir(join(other, 'dist', 'xype-factory'), { recursive: true });
    await writeFile(
      join(other, 'dist', 'xype-factory', 'cli.mjs'),
      `process.send({ say: process.argv.slice(2).join(' ') }, () => process.disconnect());`,
    );
    activate(await committedProject(place, 'adds'), other);
    Object.assign(vscode.made, {
      output: [],
      contexts: [],
      picks: [],
      clipboard: 'Sum is wrong\n',
    });
    expect(await rows()).toEqual([]);
    await vscode.made.run['xype.factory.addReport']?.();
    expect(vscode.made.output).toEqual([]);
    vscode.made.picks = ['Add'];
    await vscode.made.run['xype.factory.addReport']?.();
    expect(vscode.made.asked).toContainEqual([
      'Add the text you copied as a report?',
      'Sum is wrong',
    ]);
    // The triage here sorts nothing, so what was added stands there as it is.
    expect(vscode.made.contexts.at(-1)).toMatch(/^--panel triage/);
    expect(await rows()).toEqual([['Sum is wrong', 'not sorted yet']]);
    expect(vscode.made.output).toContain('> triage');
    const home = join(place, 'home', 'triage');
    const [project = ''] = await readdir(home);
    const [note = ''] = await readdir(join(home, project, 'typed'));
    expect(await readFile(join(home, project, 'typed', note), 'utf8')).toContain('Sum is wrong');
    // What was sorted before, as the command line leaves it.
    const reports = [
      {
        ...said,
        key: 'github/2',
        source: 'github',
        ref: '2',
        changed: 'a',
        title: 'Plain',
        outdated: true,
      },
      {
        ...{ ...said, key: 'github/3', source: 'github', ref: '3', changed: 'a' },
        ...{ title: 'A hole\u202e', security: 'words', url: 'https://github.com/a/b/issues/3' },
      },
    ];
    await writeFile(join(home, project, 'sorted.json'), JSON.stringify({ version: 1, reports }));
    expect(await rows()).toEqual([
      ['A hole<U+202E>', 'security · bug, wrong result'],
      ['Plain', 'looks real · out of date · bug, wrong result'],
      ['Sum is wrong', 'not sorted yet'],
    ]);
    const [first] = await view().getChildren();
    expect((await rows(first)).map(([name]) => name)).toEqual([
      ...['Security', 'Problem', 'Why', 'Touches', 'Link'],
    ]);
    vscode.made.opened = [];
    await vscode.made.run['xype.factory.openReport']?.(first);
    expect(vscode.made.opened).toEqual(['https://github.com/a/b/issues/3']);
    const added = (await view().getChildren()).at(-1);
    vscode.made.picks = ['Delete'];
    await vscode.made.run['xype.factory.dropReport']?.(added);
    expect(await rows()).toHaveLength(2);
    await writeFile(join(home, project, 'sorted.json'), 'broken');
    expect((await rows())[0]?.[0]).toBe('The reports cannot be read');
  }, 60_000);

  it('says what to do when nothing was copied', async () => {
    activate(await committedProject(place, 'empty'));
    Object.assign(vscode.made, { contexts: [], clipboard: ' ' });
    await vscode.made.run['xype.factory.addReport']?.();
    expect(vscode.made.contexts.join()).toContain('Copy the text of the report first');
  });
});
