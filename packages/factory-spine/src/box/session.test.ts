import { PassThrough } from 'node:stream';

import { describe, expect, it } from 'vitest';

import type { BoxEnding } from '#spine/box/box.ts';
import { ChangeRefusedError } from '#spine/box/changes.ts';
import type { RunOptions } from '#spine/box/container.ts';
import { serve } from '#spine/box/mcp.ts';
import { BoxSession } from '#spine/box/session.ts';
import { BoxError } from '#spine/errors.ts';

const DONE: BoxEnding = {
  exitCode: 0,
  timedOut: false,
  aborted: false,
  log: 'ok',
  durationMs: 2000,
};
const COMMAND = { run: 'npm test --', dir: '', args: true, network: false, about: '' };
const live = (): AbortSignal => new AbortController().signal;

interface Setup {
  readonly ending?: Partial<BoxEnding>;
  readonly pull?: () => Promise<readonly string[]>;
  readonly installed?: boolean;
  readonly push?: () => Promise<void>;
}

function session({ ending, pull, installed = true, push }: Setup = {}) {
  const ran: { words: readonly string[]; options: RunOptions }[] = [];
  const log: string[] = [];
  const made = new BoxSession({
    box: {
      run: async (words, options) => {
        log.push('run');
        ran.push({ words, options });
        await new Promise((done) => setTimeout(done, 5));
        log.push('ran');
        return { ...DONE, ...ending };
      },
    },
    sync: {
      push: push ?? (() => Promise.resolve(void log.push('push'))),
      pull: async () => {
        log.push('pull');
        return (await pull?.()) ?? [];
      },
    },
    commands: new Map([
      ['test', COMMAND],
      ['fetch', { ...COMMAND, args: false, network: true }],
    ]),
    hosts: ['a.example.com'],
    installFile: '/x/install.sh',
    installed,
  });
  return { made, ran, log };
}

describe('an agent\u2019s commands in the box', () => {
  it('run one at a time, with the files brought in step around each', async () => {
    const { made, log } = session();
    await Promise.all([made.run('test', [], live()), made.run('list', ['src'], live())]);
    expect(log).toEqual([...['push', 'run', 'ran', 'pull'], ...['push', 'run', 'ran', 'pull']]);
  });

  it('are only the listed ones, with words only where they take some', async () => {
    const { made, ran } = session();
    for (const [name, words] of [
      ['rm', []],
      ['npm test', []],
      ['constructor', []],
      ['fetch', ['x']],
      ['install', ['x']],
      ['test', ['a\0b']],
      ['test', Array.from({ length: 201 }, () => 'x')],
    ] as const) {
      expect((await made.run(name, words, live())).isError).toBe(true);
    }
    expect(ran).toEqual([]);
  });

  it('reach the registries only where the project says so', async () => {
    const { made, ran } = session();
    for (const name of ['test', 'fetch', 'install']) await made.run(name, [], live());
    const hosts = ran.map(({ options }) => options.network);
    expect(hosts).toEqual([undefined, ['a.example.com'], ['a.example.com']]);
    expect(ran[2]?.words).toEqual(['sh', '/x/install.sh']);
  });

  it('tell how they ended, what they changed, and what was not kept', async () => {
    const failed = session({ ending: { exitCode: 2 }, pull: () => Promise.resolve(['a.ts']) });
    expect(await failed.made.run('test', [], live())).toEqual({
      isError: true,
      text: 'It ended with exit code 2 after 2 s.\nIt changed "a.ts".\nOutput:\nok',
    });
    const refused = session({
      pull: () => Promise.reject(new ChangeRefusedError('"x" is a link')),
    });
    const { text, isError } = await refused.made.run('test', [], live());
    expect([
      isError,
      text.includes('None of the files it changed were kept: "x" is a link'),
    ]).toEqual([true, true]);
    const slow = session({ ending: { exitCode: null, timedOut: true, log: 'y'.repeat(60_000) } });
    const long = await slow.made.run('test', [], live());
    expect(long.text).toMatch(/^It took too long.*\nThe end of its output/);
    expect(long.text.length).toBeLessThan(31_000);
  });

  it('go on after a box error, and say once that the libraries are missing', async () => {
    let calls = 0;
    const push = (): Promise<void> => {
      calls += 1;
      return calls === 1 ? Promise.reject(new BoxError('the box failed: x')) : Promise.resolve();
    };
    const { made } = session({ installed: false, push });
    expect((await made.run('test', [], live())).text).toBe('Not run: the box failed: x.');
    expect((await made.run('test', [], live())).text).toContain('install.sh failed');
    expect((await made.run('test', [], live())).text).not.toContain('install.sh failed');
  });
});

describe('the box server\u2019s protocol', () => {
  it('answers its four methods, ignores notifications and refuses the rest', async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const heard: unknown[] = [];
    const tool = {
      name: 'run',
      description: 'd',
      inputSchema: { type: 'object' },
      call: (asked: unknown) => {
        heard.push(asked);
        return Promise.resolve({ text: 'hello', isError: false });
      },
    };
    const served = serve(tool, input, output);
    const ask = (id: number | undefined, method: string, params?: object): void => {
      input.write(`${JSON.stringify({ jsonrpc: '2.0', ...(id && { id }), method, params })}\n`);
    };
    ask(1, 'initialize', { protocolVersion: '2025-03-26' });
    ask(undefined, 'notifications/initialized');
    ask(2, 'tools/list');
    ask(3, 'tools/call', { name: 'run', arguments: { name: 'test' } });
    ask(4, 'tools/call', { name: 'other' });
    ask(5, 'resources/list');
    input.write('not json\n');
    ask(6, 'ping');
    input.end();
    await served;
    await new Promise((done) => setTimeout(done, 20));
    output.end();
    const text = (await output.toArray()).join('');
    const answers = new Map(
      text
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { id: number; result?: object; error?: object })
        .map(({ id, result, error }) => [id, result ?? error]),
    );
    expect(answers.get(1)).toMatchObject({
      protocolVersion: '2025-03-26',
      capabilities: { tools: {} },
    });
    expect(answers.get(2)).toEqual({
      tools: [{ name: 'run', description: 'd', inputSchema: { type: 'object' } }],
    });
    expect(answers.get(3)).toEqual({ content: [{ type: 'text', text: 'hello' }], isError: false });
    expect([answers.get(4), answers.get(5)]).toMatchObject([{ code: -32602 }, { code: -32601 }]);
    expect([answers.size, answers.get(6), heard]).toEqual([6, {}, [{ name: 'test' }]]);
  });
});
