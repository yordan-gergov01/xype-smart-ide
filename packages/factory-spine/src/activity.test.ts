import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { Activity, ACTIVITY_FILE, activityLines, toolLine } from '#spine/activity.ts';
import { RunnerAbortedError } from '#spine/errors.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import {
  factory,
  folder,
  live,
  spine,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import { recordingPath, SAMPLE_STAGE } from '#spine/testing/runner-contract.ts';

const TREE = join(process.cwd(), 'tree');
const ID = 'issue-5';

describe('a tool call in words', () => {
  it('names the file inside the project, and only that something else was tried', () => {
    const read = (path?: string): string =>
      toolLine({ tool: 'Read', ...(path !== undefined && { path }) }, TREE);
    expect(read(join(TREE, 'src', 'a.ts'))).toBe('reads src/a.ts');
    expect(read('src/a.ts')).toBe('reads src/a.ts');
    expect(read()).toBe('reads the project');
    expect(read(TREE)).toBe('reads the project');
    for (const path of [
      '../other/key',
      'src/../../x',
      join(TREE, '..', 'other'),
      '~/.ssh/x',
      'C:x',
    ]) {
      expect(read(path)).toBe('reads a place outside the project');
    }
  });

  it('withholds words in the place of a command', () => {
    const run = (command: string): string => toolLine({ tool: 'mcp__box__run', command }, TREE);
    expect(run('test')).toBe('runs test');
    expect(run('test --token abc')).toBe('runs a command');
  });
});

describe('the record of a run', { timeout: 60_000 }, () => {
  useSampleFactory();

  const read = async () => activityLines((await folder.read(ID, ACTIVITY_FILE)) ?? '');

  it('holds the steps, the tools and the end, and nothing an agent wrote', async () => {
    await spine.create(5);
    const activity = new Activity(folder, new FakeClock());
    activity.note('step', 'before the run');
    await activity.begin(ID);
    activity.note('step', 'intake\u001b[31m starts');
    const runner = activity.watched(new FakeRunner(recordingPath('success')));
    await runner.run({ ...SAMPLE_STAGE, cwd: TREE }, live());
    await activity.end('done');
    activity.note('step', 'after the run');
    expect((await read()).map(({ kind, text }) => `${kind}: ${text}`)).toEqual([
      'step: intake<U+001B>[31m starts',
      'tool: edits src/a.ts',
      'tool: runs test',
      'tool: searches src',
      'stop: done',
    ]);
    expect(await folder.read(ID, ACTIVITY_FILE)).not.toMatch(/private|Synthetic/);
    await activity.begin(ID);
    expect(await read()).toEqual([]);
  });

  it('withholds every line that carries a sign-in value', async () => {
    await spine.create(5);
    const activity = new Activity(folder, new FakeClock());
    const token = `ghp_${'a'.repeat(36)}`;
    await activity.begin(ID);
    activity.note('tool', toolLine({ tool: 'Write', path: `src/${token}.ts` }, TREE));
    activity.note('step', `refused: ${token}.ts`);
    await activity.end(token);
    const lines = await read();
    expect(lines.map(({ kind }) => kind)).toEqual(['tool', 'step', 'stop']);
    expect(JSON.stringify(lines)).not.toContain(token);
  });

  it('is kept by a job’s run, which says why it ended and is not held for it', async () => {
    const activity = new Activity(folder, new FakeClock());
    const { orchestrator } = await factory({ activity });
    await spine.create(5);
    await orchestrator.run(ID, live());
    const first = await read();
    expect(first.filter(({ kind }) => kind === 'tool')).not.toHaveLength(0);
    expect(first.filter(({ kind }) => kind === 'now').map(({ text }) => text)).toEqual([
      'the intake step',
      expect.stringMatching(/^intake works \(/) as string,
      'the spec step',
      expect.stringMatching(/^spec-writer works \(/) as string,
    ]);
    expect(first.at(-1)).toMatchObject({ kind: 'stop', text: 'the run ended' });
    expect(await folder.read(ID, 'integrity-hold.txt')).toBeUndefined();
  });

  it('leaves another job’s files alone when that job is refused because one runs', async () => {
    const activity = new Activity(folder, new FakeClock());
    const { orchestrator } = await factory({ activity });
    await spine.create(5);
    await spine.create(6);
    await folder.locked(ID, 'run.lock', async () => {
      await expect(orchestrator.run('issue-6', live())).rejects.toThrow('issue-5 is running');
    });
    expect(await folder.read('issue-6', ACTIVITY_FILE)).toBeUndefined();
  });

  it('stops growing, but still says who works and how it ended', async () => {
    await spine.create(5);
    const activity = new Activity(folder, new FakeClock());
    await activity.begin(ID);
    for (let i = 0; i < 2100; i += 1) activity.note('tool', 'reads a');
    activity.note('now', 'the checks run');
    await activity.end('done');
    const lines = await read();
    expect(lines).toHaveLength(2002);
    expect(lines.slice(-2).map(({ kind }) => kind)).toEqual(['now', 'stop']);
  });

  it('says that a run was stopped', async () => {
    const activity = new Activity(folder, new FakeClock());
    const { orchestrator } = await factory({ activity, recording: 'slow' });
    await spine.create(5);
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 200);
    await expect(orchestrator.run(ID, stop.signal)).rejects.toBeInstanceOf(RunnerAbortedError);
    expect((await read()).at(-1)).toMatchObject({ kind: 'stop' });
  });
});
