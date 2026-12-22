import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { main, type CliIo } from '#spine/cli.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { Spine } from '#spine/spine.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';

let root: string;
let out: string[];
let err: string[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'xype-cli-'));
  out = [];
  err = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function io(interactive = true): CliIo {
  return {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    interactive,
    cwd: root,
    clock: new FakeClock(),
  };
}

const cli = (args: string[], interactive = true): Promise<number> => main(args, io(interactive));

async function atSpecApproval(): Promise<void> {
  const spine = new Spine(new FsJobStore(root), new FakeClock());
  await spine.create(5);
  await spine.send('issue-5', { type: 'intake.accepted' });
  await spine.send('issue-5', { type: 'spec.written' });
}

describe('xype-factory', () => {
  it('creates, lists and shows a job', async () => {
    expect(await cli(['create', '5'])).toBe(0);
    expect(await cli(['list'])).toBe(0);
    expect(await cli(['show', 'issue-5'])).toBe(0);
    expect(out[0]).toBe('issue-5\tintake\tactive');
    expect(out[1]).toBe('issue-5\tintake\tactive');
    expect(JSON.parse(out[2] ?? '')).toMatchObject({ id: 'issue-5', issue: 5 });
  });

  it('works on another folder with --root', async () => {
    const other = join(root, 'project');
    expect(await main(['create', '8', '--root', 'project'], io())).toBe(1);
    expect(err[0]).toMatch(/no such project folder/);
    await mkdir(other);
    expect(await main(['create', '8', '--root', 'project'], io())).toBe(0);
    expect((await new FsJobStore(other).get('issue-8')).issue).toBe(8);
  });

  it('lets a person cancel at a terminal, and never approves without showing the spec', async () => {
    await atSpecApproval();
    expect(await cli(['approve-spec', 'issue-5'])).toBe(2);
    expect(await cli(['cancel', 'issue-5'])).toBe(0);
    expect(out).toEqual(['issue-5\tspec-approval\trejected']);
  });

  it('refuses human commands without an interactive terminal', async () => {
    await atSpecApproval();
    expect(await cli(['cancel', 'issue-5'], false)).toBe(1);
    expect(err[0]).toMatch(/interactive terminal/);
    expect((await new FsJobStore(root).get('issue-5')).status).toBe('waiting-human');
  });

  it('reports a refused transition with exit code 1', async () => {
    await cli(['create', '5']);
    expect(await cli(['mark-merged', 'issue-5'])).toBe(1);
    expect(err[0]).toMatch(/merge\.done refused/);
  });

  it('refuses bad ids and issue numbers', async () => {
    expect(await cli(['show', '../etc'])).toBe(1);
    expect(err[0]).toMatch(/Not a job id/);
    expect(await cli(['create', '-3'])).toBe(2);
    expect(await cli(['create', '0'])).toBe(2);
    expect(await cli(['create', '1e3'])).toBe(2);
  });

  it('prints usage for unknown or malformed commands', async () => {
    for (const args of [
      [],
      ['fly'],
      ['toString', 'issue-1'],
      ['show'],
      ['list', 'x'],
      ['list', 'x', 'y'],
      ['list', '--root'],
      ['list', '--root', ''],
      ['show', '--json', 'issue-1'],
    ]) {
      err = [];
      expect(await cli(args)).toBe(2);
      expect(err[0]).toMatch(/Usage: xype-factory/);
    }
  });
});
