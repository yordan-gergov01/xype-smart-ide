import { spawnSync } from 'node:child_process';

import { beforeEach, describe, expect, it } from 'vitest';

import { startLogin } from '#spine/claude-auth.ts';
import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeGitHubAccess, SAMPLE_CODE } from '#spine/testing/fake-github-access.ts';

let said: string[];
let logins: number;

beforeEach(() => {
  [said, logins] = [[], 0];
});

/** The sign-ins need no project and none of the other adapters. */
function cli(command: string, github?: FakeGitHubAccess, found = true): Promise<number> {
  const auth = new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' });
  const wiring = {
    claude: found ? { auth } : undefined,
    github,
    login: () => {
      logins += 1;
      return Promise.resolve(0);
    },
    signal: new AbortController().signal,
  } as unknown as FactoryWiring;
  const say = (text: string): void => void said.push(text);
  return main([command], { out: say, err: say, interactive: true, cwd: process.cwd(), wiring });
}

describe('xype-factory auth and login', () => {
  it('prints only whether claude is found and the sign-in method', async () => {
    expect(await cli('auth')).toBe(0);
    expect(said).toEqual(['claude: found\nsign-in: claude.ai']);
    expect(await cli('auth', undefined, false)).toBe(1);
    expect(said.at(-1)).toMatch(/^claude: not found/);
  });

  it("starts claude's own login, and refuses when claude is missing", async () => {
    expect(await cli('login')).toBe(0);
    expect(logins).toBe(1);
    expect(await cli('login', undefined, false)).toBe(1);
    expect(logins).toBe(1);
  });
});

describe('xype-factory github-login', () => {
  it('gives the person the code and the page, and says how it ended', async () => {
    expect(await cli('github-login', new FakeGitHubAccess(false))).toBe(0);
    expect(said).toEqual([
      `Type the code ${SAMPLE_CODE} on https://github.com/login/device`,
      'Signed in to GitHub.',
    ]);
    expect(await cli('github-login', new FakeGitHubAccess(false, false))).toBe(1);
    expect(said.at(-1)).toBe('The sign-in to GitHub did not finish.');
  });

  it('says where GitHub CLI comes from when there is none', async () => {
    expect(await cli('github-login')).toBe(1);
    expect(said.at(-1)).toContain('https://cli.github.com');
  });
});

describe('the sign-in without a terminal', () => {
  /** Stands for `claude auth login`: 3 when its input has ended, otherwise as `then` says. */
  const program = (then: string): string =>
    `process.stdin.on('end', () => process.exit(3)).resume();
     console.log('https://a.page/?state=x'); ${then}`;
  const start = (then: string, signal: AbortSignal): Promise<number> =>
    startLogin({ file: process.execPath, args: ['-e', program(then)] }, process.env, {
      terminal: false,
      signal,
    });

  it('keeps the input open and waits for the end', async () => {
    const { signal } = new AbortController();
    expect(await start('setTimeout(() => process.exit(0), 300)', signal)).toBe(0);
  });

  it('ends when the person stops it', async () => {
    const signal = AbortSignal.timeout(300);
    await expect(start('', signal)).rejects.toThrow('Stopped.');
  });

  it('shows nothing of what the program says', () => {
    const at = JSON.stringify(new URL('claude-auth.ts', import.meta.url).href);
    const claude = JSON.stringify({
      file: process.execPath,
      args: ['-e', program('process.exit(0)')],
    });
    const code = `import { startLogin } from ${at};
      await startLogin(${claude}, process.env, { terminal: false, signal: new AbortController().signal });`;
    const args = ['--input-type=module', '-e', code];
    const ended = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 20_000 });
    expect([ended.status, ended.stdout, ended.stderr]).toEqual([0, '', '']);
  }, 30_000);
});
