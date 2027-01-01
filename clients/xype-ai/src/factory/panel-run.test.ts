import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startRun, type PanelPerson, type PanelRun } from './panel-run.ts';

let dir: string;

/** A program that speaks as the command line does; what it does follows from its first word. */
const PROGRAM = `
import { writeFileSync } from 'node:fs';
const [panel, word, flag, root] = process.argv.slice(2);
const say = (text) => process.send({ say: text });
if (word === 'ask') {
  say(panel + ' ' + flag + ' ' + (root === process.cwd()));
  process.send({ ask: 'Go on? [y/N] ', id: 1 });
  process.on('message', ({ answer }) => { say('answer ' + answer); process.exitCode = answer ? 0 : 1; process.disconnect(); });
} else if (word === 'show') {
  process.send({ show: 'a ticket' });
  process.send({ ask: 'Go on? [y/N] ', id: 1 });
  process.on('message', () => process.disconnect());
} else if (word === 'wait') {
  say('waiting');
  process.on('message', ({ stop }) => { if (stop) { say('stopped'); process.disconnect(); } });
} else if (word === 'clean') {
  process.on('disconnect', () => setTimeout(() => writeFileSync('cleaned', 'yes'), 500));
  say('working');
} else if (word === 'type') {
  say('read this first');
  process.send({ ask: 'Password (it does not show): ', id: 1, as: 'hidden' });
  process.send({ code: 'ABCD-1234' });
  process.on('message', ({ answer }) => { say('got ' + JSON.stringify(answer)); process.disconnect(); });
} else throw new Error('broken');
`;

/** The IDE: ends the moment its program works, and waits for nothing. */
const IDE = `
import { startRun } from ${JSON.stringify(new URL('panel-run.ts', import.meta.url).href)};
const [cli, root] = process.argv.slice(2);
const person = { say: () => process.exit(7), confirm: async () => true };
await startRun({ node: process.execPath, cli, words: ['clean'], root, env: process.env }, person);
`;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xype-panel-'));
  await writeFile(join(dir, 'cli.mjs'), PROGRAM);
});

afterAll(() => rm(dir, { recursive: true, force: true }));

const QUIET: PanelPerson = {
  say: () => undefined,
  confirm: () => Promise.resolve(true),
  type: () => Promise.resolve(undefined),
  showCode: () => undefined,
};

async function start(word: string, person: Partial<PanelPerson> = {}) {
  const said: string[] = [];
  const run: PanelRun = await startRun(
    { node: process.execPath, cli: join(dir, 'cli.mjs'), words: [word], root: dir, env: {} },
    { ...QUIET, say: (text) => said.push(text), ...person },
  );
  return { run, said };
}

describe('a run without a terminal', () => {
  it('asks the person with what was said before, and passes on the answer', async () => {
    const asked: unknown[] = [];
    const { run, said } = await start('ask', {
      confirm: (question, before) => {
        asked.push(question, before);
        return Promise.resolve(true);
      },
    });
    expect(await run.ended).toBe(0);
    expect(asked).toEqual(['Go on?', ['--panel --root true']]);
    expect(said.at(-1)).toBe('answer true');
  });

  it('passes on typed words, or that the person closed the box, and the code', async () => {
    const heard: unknown[] = [];
    const typing = await start('type', {
      type: (...asked) => {
        heard.push(asked);
        return Promise.resolve('p w');
      },
      showCode: (code) => heard.push(code),
    });
    await typing.run.ended;
    expect(heard).toEqual([
      ['Password (it does not show)', ['read this first'], 'hidden'],
      'ABCD-1234',
    ]);
    expect(typing.said.at(-1)).toBe('got "p w"');
    const closed = await start('type');
    await closed.run.ended;
    expect(closed.said.at(-1)).toBe('got false');
  });

  it('keeps a text to read out of what was said, and gives it to the question', async () => {
    const before: unknown[] = [];
    const { run, said } = await start('show', {
      confirm: (_question, shown) => {
        before.push(...shown);
        return Promise.resolve(true);
      },
    });
    await run.ended;
    expect(before).toEqual(['a ticket']);
    expect(said).not.toContain('a ticket');
  });

  it('takes a dialog that failed for a no', async () => {
    const { run, said } = await start('ask', { confirm: () => Promise.reject(new Error('gone')) });
    expect(await run.ended).toBe(1);
    expect(said.at(-1)).toBe('answer false');
  });

  it('stops when it is told to', async () => {
    const { run, said } = await start('wait', {});
    run.stop();
    expect(await run.ended).toBe(0);
    expect(said).toEqual(['waiting', 'stopped']);
    run.stop();
  });

  it('lets the program clean up after the IDE has ended', async () => {
    const ide = join(dir, 'ide.mjs');
    await writeFile(ide, IDE);
    const ended = spawnSync(process.execPath, [ide, join(dir, 'cli.mjs'), dir], {
      encoding: 'utf8',
      windowsHide: true,
    });
    expect([ended.status, ended.stderr]).toEqual([7, '']);
    await vi.waitFor(
      async () => {
        expect(await readFile(join(dir, 'cleaned'), 'utf8')).toBe('yes');
      },
      { timeout: 10_000 },
    );
  }, 30_000);

  it('passes on an error nobody expected, and says when there is no program', async () => {
    const { run, said } = await start('other');
    expect(await run.ended).not.toBe(0);
    expect(said.join('\n')).toContain('broken');
    const none = { node: join(dir, 'none.exe'), cli: '', words: [], root: dir, env: {} };
    await expect(startRun(none, QUIET)).rejects.toThrow('ENOENT');
  });
});
