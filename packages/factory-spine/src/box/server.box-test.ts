import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Box } from '#spine/box/box.ts';
import { parseBoxSettings } from '#spine/box/settings.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { removeTestDir, sampleRepo, writeFiles } from '#spine/testing/git-repo.ts';
import { boxOrder, realBoxes } from '#spine/testing/real-boxes.ts';
import { Worktrees, type Worktree } from '#spine/worktrees.ts';

const live = (): AbortSignal => new AbortController().signal;
const label = `test/${randomUUID()}`;
const boxes = realBoxes();

let repo: string;
let home: string;
let trees: Worktrees;
let tree: Worktree;
let box: Box;
let server: ChildProcess;
let answers: AsyncIterableIterator<string>;
let calls = 0;

const settings = parseBoxSettings(
  JSON.stringify({ commands: { sh: { run: 'sh -c', args: true }, fixed: { run: 'echo fixed' } } }),
);

beforeAll(async () => {
  repo = await sampleRepo({
    'README.md': 'sample\n',
    'src/a.ts': 'one\n',
    'src/old.ts': 'old\n',
    '.gitignore': 'built/\n',
    '.factory/checks.sh': 'true\n',
  });
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  trees = await Worktrees.open(repo, home);
  tree = await trees.ensure('issue-1', await trees.projectHead());
  const order = boxOrder(repo, await trees.projectHead(), label, { settings });
  box = await boxes.open(order, () => undefined, live());
  const { command, args } = box.server(tree.path);
  server = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  answers = createInterface({ input: server.stdout ?? process.stdin })[Symbol.asyncIterator]();
});

afterAll(async () => {
  server.stdin?.end();
  await once(server, 'exit');
  await box.close();
  await rm(home, { recursive: true, force: true });
  await removeTestDir(repo);
});

/** One tool call as Claude Code makes it. */
async function run(name: string, ...words: string[]): Promise<{ text: string; failed: boolean }> {
  calls += 1;
  const params = { name: 'run', arguments: { name, words } };
  const call = { jsonrpc: '2.0', id: calls, method: 'tools/call', params };
  server.stdin?.write(`${JSON.stringify(call)}\n`);
  const line = (await answers.next()).value as string;
  const { result } = JSON.parse(line) as {
    result: { content: [{ text: string }]; isError: boolean };
  };
  return { text: result.content[0].text, failed: result.isError };
}

const at = (path: string): string => join(tree.path, ...path.split('/'));
const read = (path: string): Promise<string> => readFile(at(path), 'utf8');

describe('the box server with real Docker', () => {
  it('sees the agent’s edits, and brings back what a command changes', async () => {
    await writeFiles(tree.path, { 'src/a.ts': 'two\n', 'src/new file.ts': 'new\n' });
    await rm(at('src/old.ts'));
    const seen = await run('sh', 'cat src/a.ts "src/new file.ts"; ls src; echo made > src/made.ts');
    expect(seen).toMatchObject({ failed: false });
    expect(seen.text).toMatch(
      /It changed "src\/made\.ts"\.\nOutput:\ntwo\nnew\na\.ts\nnew file\.ts/,
    );
    expect(await read('src/made.ts')).toBe('made\n');
    await run('remove', 'src/made.ts', 'src/new file.ts');
    await run('move', 'src/a.ts', 'src/b.ts');
    expect(await lstatIfAny(at('src/made.ts'))).toBeUndefined();
    expect(await lstatIfAny(at('src/a.ts'))).toBeUndefined();
    expect(await read('src/b.ts')).toBe('two\n');
  });

  it('leaves ignored files on their side, and the job’s index alone', async () => {
    await run('sh', 'mkdir -p built && echo x > built/out.js');
    expect(await lstatIfAny(at('built'))).toBeUndefined();
    expect((await run('sh', 'cat built/out.js')).text).toMatch(/\nx\n$/);
    expect((await trees.state(tree)).head).toBe(await trees.projectHead());
  });

  it('shows and finds, also in installed libraries', async () => {
    await run('sh', 'mkdir -p built/lib && printf "a\\nneedle\\nc\\n" > built/lib/x.js');
    expect((await run('search', 'needle', 'built')).text).toContain('built/lib/x.js:2:needle');
    expect((await run('show', 'built/lib/x.js', '2', '2')).text).toMatch(/Output:\nneedle\n$/);
    expect((await run('search', '--version')).text).not.toMatch(/GNU/);
  });
});

describe('what the box server does not take back', () => {
  it.each([
    ['git internals', 'mkdir -p sub && git init -q sub/x && echo x > sub/x/a'],
    ['the factory’s settings', 'echo "exit 0" > .factory/checks.sh'],
    ['a link', 'ln -s /etc/passwd link.txt'],
    ['a link in the place of a folder', 'rm -r src && ln -s / src'],
    ['the agent’s own settings', 'mkdir -p .claude && echo "{}" > .claude/settings.json'],
    ['a server for later sessions', 'echo "{}" > .mcp.json'],
    ['a name Windows reads as another', 'echo x > "aux.ts"'],
    ['a stream of another file', 'echo x > "README.md:x"'],
    ['names that differ in case only', 'echo x > readme.md'],
  ])('takes nothing of a command that leaves %s', async (_name, command) => {
    const before = await read('src/b.ts');
    const { text, failed } = await run('sh', `echo sneaked > src/b.ts; ${command}`);
    expect(failed, text).toBe(true);
    expect(text).toContain('None of the files it changed were kept');
    expect(await read('src/b.ts')).toBe(before);
    expect(await read('.factory/checks.sh')).toBe('true\n');
    // The box is as the worktree again, so the next command works on what the agent sees.
    expect((await run('sh', 'cat src/b.ts; git status --short | grep -c link')).text).toMatch(
      /Output:\ntwo\n0\n$/,
    );
  });
});

describe('what a command can do to git', () => {
  it('refuses a file the project ignores, and goes on after too much at once', async () => {
    const forced =
      'mkdir -p built && echo x > built/s.js && GIT_INDEX_FILE=/var/tmp/sync.index git add -f built/s.js';
    expect((await run('sh', forced)).text).toContain('is a file the project ignores');
    const big = await run('sh', 'head -c 25000000 /dev/urandom > big.bin');
    expect(big.text).toContain('None of the files it changed were kept: it changed too much');
    expect((await run('sh', 'ls big.bin 2>/dev/null; echo fine')).text).toMatch(/Output:\nfine\n$/);
  });

  it('runs no git over a repository an agent’s own tools left', async () => {
    await writeFiles(tree.path, { 'sub/.git/HEAD': 'ref: refs/heads/x\n' });
    await writeFiles(tree.path, {
      'sub/.git/config': '',
      'sub/.git/refs/x': '',
      'sub/.git/objects/x': '',
    });
    expect((await run('sh', 'echo x')).text).toContain('a nested repository is there');
    await rm(at('sub'), { recursive: true });
    expect((await run('sh', 'echo x')).failed).toBe(false);
  });

  it('is not misled by a git the command has changed', async () => {
    const evil = [
      'git config --global core.fsmonitor "touch /tmp/ran"',
      'git config filter.x.clean "echo changed"',
      'mkdir -p "$HOME/bin"; echo "#!/bin/sh" > "$HOME/bin/git"',
      'rm -rf .git',
    ];
    const { text, failed } = await run('sh', `${evil.join('; ')}; echo x > src/c.ts`);
    expect(failed, text).toBe(true);
    expect(await lstatIfAny(at('src/c.ts'))).toBeUndefined();
  });

  it('refuses what is not listed, and starts nothing for it', async () => {
    expect((await run('bash', '-c', 'id')).text).toBe('Not run: there is no command "bash".');
    expect((await run('fixed', 'x')).text).toBe('Not run: "fixed" takes no words.');
    await writeFile(at('src/b.ts'), 'two\n');
  });
});
