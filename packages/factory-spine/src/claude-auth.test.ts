import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  assertSubscription,
  ClaudeCliAuth,
  findClaude,
  type AuthStatus,
} from '#spine/claude-auth.ts';
import { ClaudeAuthError } from '#spine/errors.ts';
import { authContract, type AuthScenario } from '#spine/testing/auth-contract.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-claude-auth.mjs', import.meta.url));
const METHOD: Readonly<Record<AuthScenario, string>> = {
  subscription: 'claude.ai',
  'api-key': 'api_key',
  'signed-out': 'none',
  broken: 'crash',
};

const cli = (method: string, env: Record<string, string> = {}): ClaudeCliAuth =>
  new ClaudeCliAuth({ file: process.execPath, args: [FAKE, method] }, env);

authContract('ClaudeCliAuth', (scenario) => cli(METHOD[scenario]));
authContract('FakeClaudeAuth', (scenario) => {
  const status: Readonly<Record<AuthScenario, AuthStatus | 'broken'>> = {
    subscription: { loggedIn: true, method: 'claude.ai', account: 'sample@example.invalid' },
    'api-key': { loggedIn: true, method: 'api_key' },
    'signed-out': { loggedIn: false, method: 'none' },
    broken: 'broken',
  };
  return new FakeClaudeAuth(status[scenario]);
});

const live = (): AbortSignal => new AbortController().signal;

describe('ClaudeCliAuth', () => {
  it('drops billing variables before claude starts', async () => {
    const status = await cli('claude.ai', { ANTHROPIC_API_KEY: 'sample' }).status(live());
    expect(status.method).toBe('claude.ai');
  });

  it('calls the method "unknown" when a signed-in claude prints no JSON', async () => {
    await expect(cli('garbage').status(live())).resolves.toEqual({
      loggedIn: true,
      method: 'unknown',
    });
  });

  it('takes no account that is not an address', async () => {
    for (const email of ['two words@example.invalid', 'a@b\u202Ec', 'a\u3164b@c.d', '<b>@x', 7]) {
      const status = await cli('claude.ai', { SAMPLE_EMAIL: JSON.stringify(email) }).status(live());
      expect(status).toEqual({ loggedIn: true, method: 'claude.ai' });
    }
  });

  it('refuses a relative executable', () => {
    expect(() => new ClaudeCliAuth({ file: 'claude', args: [] }, {})).toThrow(ClaudeAuthError);
  });

  it('fails cleanly when the executable does not exist', async () => {
    const missing = new ClaudeCliAuth({ file: '/xype-no-such-folder/tool', args: [] }, {});
    await expect(missing.status(live())).rejects.toBeInstanceOf(ClaudeAuthError);
  });
});

describe('findClaude', () => {
  const home = join('/', 'home', 'sample');
  const found =
    (...present: string[]) =>
    (path: string): boolean =>
      present.includes(path);

  it('prefers XYPE_CLAUDE_PATH and refuses a relative one', () => {
    const env = { XYPE_CLAUDE_PATH: '/opt/c/claude' };
    expect(findClaude({ env, home, platform: 'linux', isFile: () => true })).toBe('/opt/c/claude');
    expect(() => findClaude({ env, home, platform: 'linux', isFile: () => false })).toThrow(
      ClaudeAuthError,
    );
    const launcher = { XYPE_CLAUDE_PATH: '/opt/c/claude.cmd' };
    expect(() =>
      findClaude({ env: launcher, home, platform: 'win32', isFile: () => true }),
    ).toThrow(ClaudeAuthError);
    expect(() =>
      findClaude({ env: { XYPE_CLAUDE_PATH: 'claude' }, home, platform: 'linux' }),
    ).toThrow(ClaudeAuthError);
  });

  it("finds the native installer's place before PATH", () => {
    const native = join(home, '.local', 'bin', 'claude');
    const env = { PATH: '/usr/bin' };
    const isFile = found(native, join('/usr/bin', 'claude'));
    expect(findClaude({ env, home, platform: 'linux', isFile })).toBe(native);
  });

  it('uses claude.exe on Windows and reads the Path variable in any case', () => {
    const dir = join('/', 'tools');
    const isFile = found(join(dir, 'claude.exe'));
    expect(findClaude({ env: { Path: dir }, home, platform: 'win32', isFile })).toBe(
      join(dir, 'claude.exe'),
    );
  });

  it('skips relative PATH entries, so a worktree never supplies claude', () => {
    const isFile = (path: string): boolean => path.endsWith('claude');
    const env = { PATH: ['.', 'bin', ''].join(process.platform === 'win32' ? ';' : ':') };
    expect(findClaude({ env, home: 'relative-home', platform: 'linux', isFile })).toBeUndefined();
  });
});

describe('assertSubscription', () => {
  it('accepts only a claude.ai sign-in', () => {
    expect(() => {
      assertSubscription({ loggedIn: true, method: 'claude.ai' });
    }).not.toThrow();
    for (const status of [
      { loggedIn: false, method: 'none' },
      { loggedIn: true, method: 'api_key' },
      { loggedIn: true, method: 'oauth_token' },
      { loggedIn: true, method: 'unknown' },
    ]) {
      expect(() => {
        assertSubscription(status);
      }).toThrow(ClaudeAuthError);
    }
  });
});
