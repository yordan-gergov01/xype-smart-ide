import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DockerBoxes } from '#spine/box/docker-boxes.ts';
import { Docker, enginesOf, findDocker } from '#spine/box/docker.ts';
import { removeTestDir } from '#spine/testing/git-repo.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'xype-docker-'));
});

afterEach(() => removeTestDir(dir));

const never = (): Promise<never> => Promise.reject(new Error('the box is gone'));
const live = (): AbortSignal => new AbortController().signal;

/** Puts a program with this name and these shell lines into a folder of its own. */
async function program(name: string, lines = 'exit 1'): Promise<string> {
  const bin = join(dir, 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, name), `#!/bin/sh\n${lines}\n`);
  await chmod(join(bin, name), 0o755);
  return bin;
}

describe('the Docker of this machine', () => {
  it('is only asked over a local pipe or socket', () => {
    expect(enginesOf('C:/Users/a', 'win32').every((at) => at.startsWith('npipe:////./'))).toBe(
      true,
    );
    expect(enginesOf('/home/a', 'linux')).toEqual([
      'unix:///home/a/.docker/run/docker.sock',
      'unix:///var/run/docker.sock',
    ]);
  });

  it.runIf(process.platform === 'win32')('is found on PATH and beside Docker Desktop', async () => {
    const bin = await program('docker.exe');
    expect(findDocker({ PATH: bin }, 'win32')).toBe(join(bin, 'docker.exe'));
    const desktop = join(dir, 'Docker', 'Docker', 'resources', 'bin');
    await mkdir(desktop, { recursive: true });
    await writeFile(join(desktop, 'docker.exe'), '');
    expect(findDocker({ PROGRAMFILES: dir }, 'win32')).toBe(join(desktop, 'docker.exe'));
    expect(findDocker({ PATH: dir }, 'win32')).toBeUndefined();
  });
});

// A shell script stands for `docker`; on Windows the tests with the real one cover this.
describe.runIf(process.platform !== 'win32')('what a person is told about Docker', () => {
  const boxes = async (lines: string): Promise<DockerBoxes> =>
    new DockerBoxes({
      env: { PATH: await program('docker', lines) },
      home: dir,
      platform: process.platform,
      config: join(dir, 'config'),
    });

  it.each([
    ['does not run', 'exit 1'],
    ['does not run', 'echo'],
    ['too old', 'echo linux 8000000000 27.5.1'],
    ['Linux', 'echo windows 8000000000 29.1.0'],
  ])('names what is wrong: %s', async (told, lines) => {
    await expect((await boxes(lines)).ready(live())).rejects.toThrow(told);
  });

  it('is nothing when it runs, and leftovers of the project are removed', async () => {
    const calls = join(dir, 'calls');
    const ready = await boxes(
      `echo "$@" >> '${calls}'\ncase "$*" in *info*) echo linux 8000000000 29.1.0;; *) echo old;; esac`,
    );
    await ready.sweep('sample');
    await ready.ready(live());
    await ready.sweep('sample');
    const asked = await readFile(calls, 'utf8');
    expect(asked).toContain('label=xype.box=sample');
    expect(asked).toMatch(/ rm .*old/);
  });

  it('never holds what the program printed or the paths of the person', async () => {
    const file = join(await program('docker', 'echo private; exit 3'), 'docker');
    const docker = new Docker({ file, engine: 'unix:///none', config: dir });
    const failed = docker.do('it could not start', ['run']);
    await expect(failed).rejects.toThrow(/^the box failed: it could not start$/);
  });

  it('ends a command at its time, its stop, and too much output', async () => {
    const file = join(await program('docker', 'exec sleep 20'), 'docker');
    const docker = new Docker({ file, engine: 'unix:///none', config: dir });
    expect((await docker.ask(['info'], { timeoutMs: 100 })).code).not.toBe(0);
    expect((await docker.ask(['info'], { signal: AbortSignal.abort() })).code).not.toBe(0);
    const loud = join(await program('docker', 'echo hello; echo trouble >&2; exit 4'), 'docker');
    const talks = new Docker({ file: loud, engine: 'unix:///none', config: dir });
    expect((await talks.ask(['logs'], { maxBytes: 2 })).code).toBe(-1);
    const said = await talks.follow(['exec'], { timeoutMs: 10_000, signal: live(), stop: never });
    expect(said).toMatchObject({ exitCode: 4, timedOut: false, aborted: false });
    expect(said.log).toContain('hello');
    expect(said.log).toContain('trouble');
  });

  it('ends a long command itself when the box cannot be told to stop', async () => {
    const file = join(await program('docker', 'exec sleep 20'), 'docker');
    const docker = new Docker({ file, engine: 'unix:///none', config: dir });
    const late = await docker.follow(['exec'], { timeoutMs: 100, signal: live(), stop: never });
    expect(late).toMatchObject({ exitCode: null, timedOut: true, aborted: false });
    const signal = AbortSignal.abort();
    const cut = await docker.follow(['exec'], { timeoutMs: 10_000, signal, stop: never });
    expect(cut).toMatchObject({ exitCode: null, timedOut: false, aborted: true });
  });
});
