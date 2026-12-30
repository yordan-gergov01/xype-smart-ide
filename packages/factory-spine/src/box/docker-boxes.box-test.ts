import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BoxGate } from '#spine/box/box-gate.ts';
import type { Box, BoxEnding, BoxOrder } from '#spine/box/box.ts';
import { DockerBoxes } from '#spine/box/docker-boxes.ts';
import { BoxError } from '#spine/errors.ts';
import { gitValue } from '#spine/git.ts';
import { gateContract } from '#spine/testing/gate-contract.ts';
import { commitFiles, removeTestDir, sampleRepo } from '#spine/testing/git-repo.ts';
import { boxOrder, docker, realBoxes } from '#spine/testing/real-boxes.ts';

const live = (): AbortSignal => new AbortController().signal;
const silent = (): undefined => undefined;
const label = `test/${randomUUID()}`;
const boxes = realBoxes();

let repo: string;
let commit: string;
beforeAll(async () => {
  repo = await sampleRepo({ 'README.md': 'sample\n', '.gitignore': 'built/\n' });
  await commitFiles(repo, { 'secret-history.txt': 'gone soon\n' });
  await commitFiles(repo, { 'secret-history.txt': 'x\n' });
  commit = await gitValue(repo, ['rev-parse', 'HEAD']);
  await boxes.ready(live());
});
afterAll(async () => {
  await boxes.sweep(label);
  await removeTestDir(repo);
});

const settings = { commands: new Map(), hosts: ['registry.npmjs.org'] };
const order = (more: Partial<BoxOrder> = {}): BoxOrder =>
  boxOrder(repo, commit, label, { settings, ...more });

gateContract(
  'BoxGate with Docker',
  () => new BoxGate(boxes),
  () => order(),
);

let box: Box;
const run = (text: string, timeoutMs = 60_000): Promise<BoxEnding> =>
  box.script({ text, env: {}, timeoutMs }, live());

beforeAll(async () => {
  // The network is there for this script only, and only to the registries.
  const install = [
    'mkdir -p node_modules left && echo lib > node_modules/lib.js && echo x > left/a',
    'ask() { curl -s -o /dev/null -m 8 -w "$1=%{http_code}\\n" "$2" || true; }',
    'ask registry https://registry.npmjs.org/',
    'ask other https://example.com/',
    'ask plain http://registry.npmjs.org/',
    'ask address https://1.1.1.1/',
    // An allowed name for the proxy, another one inside the connection.
    'curl -sk -o /dev/null -m 8 -w "front=%{http_code}\\n" --connect-to ::registry.npmjs.org:443 https://example.com/ || true',
    'curl -s -m 5 --noproxy "*" https://registry.npmjs.org/ > /dev/null && echo DIRECT || true',
    '(setsid sleep 500 > /dev/null 2>&1 &)',
  ].join('\n');
  box = await boxes.open(order({ install }), silent, live());
});

describe('what a real box used', () => {
  it('is told by the kernel, and not at all once the box is gone', async () => {
    const other = await boxes.open(order({ install: 'true' }), silent, live());
    const used = await other.use();
    expect(used?.outOfMemory).toBe(false);
    expect(used?.peakMb).toBeGreaterThan(0);
    expect(used?.cpuMs).toBeGreaterThan(0);
    await other.close();
    expect(await other.use()).toBeUndefined();
  });
});

describe('a real box and the network', () => {
  it('lets the install reach a registry and nothing else', () => {
    const { log, exitCode } = box.installed;
    expect(exitCode).toBe(0);
    expect(log).toMatch(/registry=200/);
    for (const name of ['other', 'plain', 'address', 'front'])
      expect(log).not.toMatch(`${name}=200`);
    expect(log).not.toContain('DIRECT');
  });

  it('has no network afterwards, nor a process of the install', async () => {
    const { log } = await run(
      [
        'tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " "',
        'for at in https://registry.npmjs.org http://1.1.1.1 http://host.docker.internal http://172.17.0.1; do',
        '  curl -s -m 4 -o /dev/null $at && echo REACHED $at',
        'done',
        'cat /proc/[0-9]*/comm',
      ].join('\n'),
    );
    expect(log.split('\n')[0]).toBe('lo');
    expect(log).not.toContain('REACHED');
    expect(log.split('\n').filter((name) => name === 'sleep')).toHaveLength(1);
  });

  it('holds the project’s two commits and nothing of this machine', async () => {
    const { log } = await run(
      [
        'cat README.md; git status --short; git log --oneline | wc -l; git remote; git config -l --local',
        'env | cut -d= -f1; cat /proc/mounts; ls /var/run/docker.sock /mnt /host 2>&1',
      ].join('\n'),
    );
    expect(log).toMatch(/^sample\n1\n/);
    expect(log).not.toMatch(/docker\.sock$/m);
    expect(log).not.toMatch(/\b(?:9p|drvfs|virtiofs|fuse\S*) /);
    for (const name of ['USERPROFILE', 'APPDATA', 'USERNAME']) expect(log).not.toContain(name);
    expect(existsSync(join(repo, 'node_modules'))).toBe(false);
  });
});

describe('a real box and its commands', () => {
  afterAll(() => box.close());

  it('gives a command no rights, and nothing to write but the project', async () => {
    const { log } = await run(
      [
        'id -u; grep -E "^(CapEff|NoNewPrivs|Seccomp):" /proc/self/status',
        'for at in /etc/x /usr/bin/x /var/tmp/xype/x /x; do echo x 2>/dev/null > $at && echo WROTE $at; done',
        'kill -9 1 2>/dev/null; kill -9 $(pgrep -o sleep) 2>/dev/null && echo KILLED; unshare -Ur true 2>/dev/null && echo NAMESPACE; true',
      ].join('\n'),
    );
    expect(log).toMatch(/^1000\nNoNewPrivs:\t1\nSeccomp:\t2\n|^1000\nCapEff:\t0+\nNoNewPrivs:\t1/);
    expect(log).toMatch(/CapEff:\t0+\n/);
    expect(log).not.toMatch(/WROTE|KILLED|NAMESPACE/);
  });

  it('ends what a command left running, also when it hides from its shell', async () => {
    const left = '(setsid sh -c "trap \\"\\" TERM INT; sleep 400" > /dev/null 2>&1 &); echo done';
    expect((await run(left)).log).toBe('done\n');
    const slow = await run('sleep 300', 1000);
    expect(slow).toMatchObject({ timedOut: true, exitCode: null });
    expect((await run('pgrep -f "sleep [34]00" || echo none')).log).toBe('none\n');
  });

  it('survives a command that uses up its processes', async () => {
    const bomb = await run('f() { f | f & }; f; sleep 20', 6000);
    expect(bomb.exitCode).not.toBe(0);
    expect((await run('echo alive')).log).toBe('alive\n');
  });
});

describe('boxes that go wrong', () => {
  it('take the proxy and the network of a cut-off command with them', async () => {
    const cut = await boxes.open(order(), silent, live());
    const [name = ''] = docker(
      'ps',
      '--format',
      '{{.Names}}',
      '--filter',
      `label=xype.box=${label}`,
    )
      .split('\n')
      .filter((one) => one.startsWith('xype-box-'));
    const labels = ['--label', `xype.box=${label}`, '--label', `xype.box.of=${name}`];
    docker('network', 'create', '--internal', ...labels, `${name}-left-net`);
    docker('run', '-d', '--rm', ...labels, 'node:24.24.0-bookworm', 'sleep', '600');
    await cut.close();
    expect(docker('ps', '-q', '--filter', `label=xype.box.of=${name}`)).toBe('');
    expect(docker('network', 'ls', '-q', '--filter', `label=xype.box.of=${name}`)).toBe('');
  });

  it('leave nothing behind when they are stopped, or their spine was ended', async () => {
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 4000);
    await expect(
      boxes.open(order({ install: 'sleep 300' }), silent, stop.signal),
    ).rejects.toBeInstanceOf(BoxError);
    const filter = ['--filter', `label=xype.box=${label}`, '-q'];
    expect(docker('ps', '-a', ...filter)).toBe('');
    expect(docker('network', 'ls', ...filter)).toBe('');
    // Never closed, as after a crash; the next run knows only the label.
    await boxes.open(order(), silent, live());
    expect(docker('ps', '-a', ...filter)).not.toBe('');
    const next = new DockerBoxes({
      env: process.env,
      home: process.env.HOME ?? process.env.USERPROFILE ?? '',
      platform: process.platform,
      config: join(repo, '..', `xype-docker-${randomUUID()}`),
    });
    await next.ready(live());
    await next.sweep(label);
    expect(docker('ps', '-a', ...filter)).toBe('');
  });
});

describe('boxes that cannot be made', () => {
  it('tell of an install that fails, and of an image that cannot be made', async () => {
    const box = await boxes.open(
      order({ install: 'echo no such package; exit 7' }),
      silent,
      live(),
    );
    expect(box.installed).toMatchObject({ exitCode: 7, log: 'no such package\n' });
    await box.close();
    const dockerfile = 'FROM node:24.24.0-bookworm\nRUN exit 1\n';
    await expect(boxes.open(order({ dockerfile }), silent, live())).rejects.toThrow(
      'box.Dockerfile',
    );
  });

  it('are refused where there is no Docker', async () => {
    const none = new DockerBoxes({ env: {}, home: '/none', platform: 'win32', config: '/none' });
    await expect(none.ready(live())).rejects.toThrow('Docker was not found');
  });
});
