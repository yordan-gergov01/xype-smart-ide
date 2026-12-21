import { execFileSync, execSync, fork, spawn, spawnSync } from 'node:child_process';
import dgram from 'node:dgram';
import dns, { lookup } from 'node:dns';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import http2 from 'node:http2';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { Worker } from 'node:worker_threads';

import { afterEach, describe, expect, it } from 'vitest';

interface Guard {
  readonly takeRefusals: () => string[];
  readonly isLocalHost: (host: unknown) => boolean;
  readonly startsClaude: (file: unknown, args: readonly unknown[], shell?: boolean) => boolean;
  readonly startsGh: (file: unknown, args: readonly unknown[], shell?: boolean) => boolean;
}

const guard = (globalThis as Record<symbol, Guard | undefined>)[Symbol.for('xype.networkGuard')];

/** Hosts of `tools/paid_api_hosts.txt`, the list the Python guard and the hooks share. */
const PAID_HOSTS = readFileSync(
  new URL('../../../tools/paid_api_hosts.txt', import.meta.url),
  'utf8',
)
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))
  .map((line) => line.split('/')[0] ?? '');

// Documentation addresses and `.invalid` names: a broken guard still reaches nobody.
const AWAY = '192.0.2.1';
const AWAY_NAME = 'api.example.invalid';
const ignore = (): void => {
  /* never called */
};

afterEach(() => {
  guard?.takeRefusals();
});

describe('the vitest network guard', () => {
  it('is installed, with an empty Claude config folder as a backstop', () => {
    expect(guard).toBeDefined();
    expect(process.env.CLAUDE_CONFIG_DIR).toMatch(/xype-no-claude-/);
    expect(Object.keys(process.env).filter((n) => /^ANTHROPIC_/i.test(n))).toEqual([]);
  });

  it('refuses TCP and TLS to another host, however it is reached', () => {
    expect(() => net.connect({ host: AWAY, port: 443 })).toThrow(/network guard/);
    expect(() => net.connect(443, AWAY)).toThrow(/network guard/);
    expect(() => new net.Socket().connect('443' as never, AWAY)).toThrow(/network guard/);
    expect(() => tls.connect({ host: AWAY, port: 443 })).toThrow(/network guard/);
    expect(() => https.request({ host: AWAY, port: 443 })).toThrow(/network guard/);
    expect(() => http2.connect(`https://${AWAY}`)).toThrow(/network guard/);
  });

  it('refuses every paid API host at connect time', () => {
    expect(PAID_HOSTS.length).toBeGreaterThan(3);
    for (const host of PAID_HOSTS) {
      expect(() => net.connect({ host, port: 443 })).toThrow(/network guard/);
    }
  });

  it('refuses fetch, lookups and DNS queries for another host', async () => {
    await expect(fetch(`https://${AWAY_NAME}/v1`)).rejects.toThrow(/network guard/);
    expect(() => {
      dns.lookup(AWAY_NAME, ignore);
    }).toThrow(/network guard/);
    expect(() => {
      lookup(AWAY_NAME, ignore);
    }).toThrow(/network guard/);
    expect(() => {
      dns.resolve4(AWAY_NAME, ignore);
    }).toThrow(/network guard/);
    expect(() => {
      new dns.Resolver().resolveTxt(AWAY_NAME, ignore);
    }).toThrow(/network guard/);
    await expect(async () => dns.promises.resolve(AWAY_NAME)).rejects.toThrow(/network guard/);
    await expect(async () => promisify(dns.lookup)(AWAY_NAME)).rejects.toThrow(/network guard/);
  });

  it('checks what a custom lookup returns', async () => {
    const liar = (_h: string, _o: unknown, done: (e: null, a: string, f: number) => void): void => {
      done(null, AWAY, 4);
    };
    const failure = await new Promise<Error>((settle) => {
      const socket = net.connect({ host: 'localhost', port: 443, lookup: liar });
      socket.on('error', settle);
    });
    expect(failure.message).toMatch(/network guard/);
  });

  it('refuses UDP to another host', () => {
    const socket = dgram.createSocket('udp4');
    try {
      expect(() => {
        socket.send('x', 53, AWAY);
      }).toThrow(/network guard/);
    } finally {
      socket.close();
    }
  });

  it('refuses worker threads, which would run unguarded', () => {
    expect(() => new Worker('process.exit(0)', { eval: true })).toThrow(/worker threads/);
  });

  it('allows this machine', async () => {
    const server = net.createServer((s) => s.end('ok'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as net.AddressInfo;
    const text = await new Promise<string>((done, fail) => {
      const client = net.connect({ host: 'localhost', port });
      client.on('data', (d) => {
        done(String(d));
      });
      client.on('error', fail);
    });
    server.close();
    expect(text).toBe('ok');
  });

  it.each([
    ['localhost', true],
    ['localhost.', true],
    ['spine.localhost', true],
    ['127.0.0.1', true],
    ['[::1]', true],
    ['::ffff:127.0.0.1', true],
    ['::ffff:7f00:1', true],
    ['api.example.com', false],
    ['10.0.0.1', false],
    ['localhost.example.com', false],
    [undefined, false],
  ])('treats %s as local: %s', (host, local) => {
    expect(guard?.isLocalHost(host)).toBe(local);
  });
});

describe('the claude tripwire', () => {
  // Paths that do not exist: if the tripwire ever broke, nothing real would start.
  const NOWHERE = '/xype-no-such-folder';
  const CLI = `${NOWHERE}/node_modules/@anthropic-ai/claude-code/cli.js`;

  it('refuses to start the real claude however it is called', () => {
    expect(() => spawn(`${NOWHERE}/claude`, ['--version'])).toThrow(/real claude/);
    expect(() => execFileSync(`${NOWHERE}/claude.exe`, ['--version'])).toThrow(/real claude/);
    expect(() => spawnSync(`${NOWHERE}/claude.cmd`, ['--version'])).toThrow(/real claude/);
    expect(() => spawn(`${NOWHERE}/claude --version`, { shell: true })).toThrow(/real claude/);
    expect(() => spawnSync(`${NOWHERE}/claude --version`, { shell: true })).toThrow(/real claude/);
    expect(() => execSync(`${NOWHERE}/claude --version`)).toThrow(/real claude/);
    expect(() => spawn(process.execPath, [CLI, '--version'])).toThrow(/real claude/);
    expect(() => fork(CLI, ['--version'])).toThrow(/real claude/);
  });

  it('lets ordinary node through', () => {
    const out = execFileSync(process.execPath, ['-e', 'process.stdout.write("ok")']);
    expect(String(out)).toBe('ok');
  });

  it.each([
    ['C:/Users/me/.local/bin/claude.exe', [], false, true],
    ['/usr/local/bin/claude', [], false, true],
    ['C:/npm/claude.ps1', [], false, true],
    ['cmd.exe', ['/d', '/s', '/c', '"claude -p x"'], false, true],
    ['powershell.exe', ['-c', 'claude -p x'], false, true],
    ['C:/Program Files/Git/bin/bash.exe', ['-c', 'claude -p x'], false, true],
    ['/usr/bin/env', ['claude', '-p', 'x'], false, true],
    ['npx', ['@anthropic-ai/claude-code', '-p', 'x'], false, true],
    ['npx.cmd', ['claude'], false, true],
    ['claude -p x', [], true, true],
    ['/bin/sh', ['-c', 'echo `claude -p x`'], false, true],
    ['/bin/sh', ['-c', 'claude>out'], false, true],
    ['node', ['/repo/node_modules/.bin/claude', '-p', 'x'], false, true],
    ['node', ['fake-claude.mjs', '-p', 'about claude'], false, false],
    ['/bin/sh', ['-c', 'node fake-claude.mjs'], false, false],
  ])('knows whether %s %j (shell %s) starts claude', (file, args, shell, starts) => {
    expect(guard?.startsClaude(file, args, shell)).toBe(starts);
  });
});

describe('the gh tripwire', () => {
  const NOWHERE = '/xype-no-such-folder';

  it('refuses to start the real gh', () => {
    expect(() => spawn(`${NOWHERE}/gh`, ['issue', 'list'])).toThrow(/real gh/);
    expect(() => execFileSync(`${NOWHERE}/gh.exe`, ['auth', 'status'])).toThrow(/real gh/);
    expect(() => execSync(`${NOWHERE}/gh issue list`)).toThrow(/real gh/);
  });

  it.each([
    ['C:/Program Files/GitHub CLI/gh.exe', [], false, true],
    ['C:/tools/gh.cmd', [], false, true],
    ['cmd.exe', ['/c', 'gh.bat issue list'], false, true],
    ['/bin/sh', ['-c', 'gh api user'], false, true],
    ['gh issue list', [], true, true],
    ['node', ['fake-gh.mjs', 'issue', 'list'], false, false],
    ['/bin/sh', ['-c', 'echo high'], false, false],
  ])('knows whether %s %j (shell %s) starts gh', (file, args, shell, starts) => {
    expect(guard?.startsGh(file, args, shell)).toBe(starts);
  });
});
