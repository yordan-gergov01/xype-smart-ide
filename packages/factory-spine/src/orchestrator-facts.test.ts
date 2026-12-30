import { describe, expect, it, vi } from 'vitest';

import { BoxError, GitError } from '#spine/errors.ts';
import { instructionsDigest } from '#spine/run-facts.ts';
import { jsonLines } from '#spine/run-lines.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { noteTrouble } from '#spine/troubles.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import {
  factory,
  folder,
  live,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';

const ID = 'issue-5';
const USE = { peakMb: 300, cpuMs: 1200, outOfMemory: false };

type Lines = ReturnType<typeof jsonLines>;
const read = async (): Promise<Lines> => jsonLines((await folder.read(ID, 'runs.jsonl')) ?? '');
const troubles = async (): Promise<unknown[]> =>
  (await read()).filter((line) => 'trouble' in line).map(({ stage, trouble }) => [stage, trouble]);

useSampleFactory();

describe('what a job keeps for its evaluation', { timeout: 120_000 }, () => {
  it('counts tools, repeated requests, tokens and the box of an agent run', async () => {
    await throughApproval({ boxes: new FakeBoxes({ use: USE }) });
    const ended = (await read()).filter((line) => 'subtype' in line);
    const built = ended.find(({ agent }) => agent === 'builder');
    expect(built).toMatchObject({
      tools: { edit: 1, command: 1, grep: 1 },
      busy: { overloaded: 2, other: 1 },
      claude: '9.9.9-synthetic',
      tokens: { input: 105, output: 26, cacheRead: 3007, cacheWrite: 408 },
      box: { installMs: 1, installed: true, ...USE },
    });
    const prompt = (await folder.read(ID, 'prompts/builder.md')) ?? '';
    expect(built?.instructions).toBe(instructionsDigest(prompt));
    // Only agents that change files have a box.
    expect(ended.find(({ agent }) => agent === 'reviewer-code')).not.toHaveProperty('box');
  });

  it('runs the same, and closes its boxes, when they cannot tell what they used', async () => {
    const boxes = new FakeBoxes({ use: 'fails' });
    const { job } = await throughApproval({ boxes });
    expect([job.stage, boxes.left]).toEqual(['merge', 0]);
    const built = (await read()).find((line) => line.agent === 'builder' && 'subtype' in line);
    expect(built?.box).toEqual({ installMs: 1, installed: true });
  });

  it('keeps no word of the session', async () => {
    await throughApproval();
    const text = JSON.stringify(await read());
    for (const word of ['private', 'Synthetic', 'src/']) expect(text).not.toContain(word);
  });

  it('notes the install and the box of the checks', async () => {
    await throughApproval();
    const checks = (await read()).filter((line) => 'checks' in line);
    expect(checks).toMatchObject([
      { stage: 'gate', checks: 'passed', box: { installMs: 1, installed: true } },
    ]);
  });

  it('says that the install failed, or that the box had no memory left', async () => {
    const use = { ...USE, outOfMemory: true };
    const boxes = new FakeBoxes({ use, installed: { exitCode: 7 } });
    await throughApproval({ boxes });
    const built = (await read()).find((line) => line.agent === 'builder' && 'subtype' in line);
    expect(built?.box).toMatchObject({ installed: false, outOfMemory: true });
  });

  it('says what a run without a result did', async () => {
    const { orchestrator } = await factory({ recording: 'repeats' });
    await spine.create(5);
    await orchestrator.run(ID, live());
    const [end] = (await read()).filter((line) => 'end' in line);
    expect(end).toMatchObject({ end: 'no-progress', instructions: expect.any(String) as string });
    const calls = Object.values(end?.tools as Record<string, number>);
    expect(calls.reduce((all, one) => all + one, 0)).toBeGreaterThan(0);
    // The agent's own failure is no trouble of the machine.
    expect(await troubles()).toEqual([]);
  });

  it('notes a session that ended without a result as a trouble', async () => {
    const { orchestrator } = await factory({ recording: 'no-result' });
    await spine.create(5);
    await orchestrator.run(ID, live());
    expect(await troubles()).toEqual([['intake', 'claude']]);
  });

  it('notes that there was no box, before anything runs', async () => {
    const { orchestrator, runner } = await factory({ boxes: new FakeBoxes({ missing: 'none' }) });
    await spine.create(5);
    await expect(orchestrator.run(ID, live())).rejects.toBeInstanceOf(BoxError);
    expect(runner.runs).toEqual([]);
    expect(await troubles()).toEqual([['intake', 'docker']]);
    // Noting it is no reason to hold the job.
    await (await factory()).orchestrator.run(ID, live());
    expect((await spine.get(ID)).stage).toBe('spec-approval');
  });

  it('notes nothing before the cut-off steps are compared', async () => {
    const { orchestrator, trees } = await factory();
    await spine.create(5);
    vi.spyOn(trees, 'recorded').mockRejectedValue(new GitError('git failed'));
    await expect(orchestrator.run(ID, live())).rejects.toBeInstanceOf(GitError);
    expect(await troubles()).toEqual([]);
  });

  it('notes a trouble behind a line that was cut off', async () => {
    await spine.create(5);
    await folder.write(ID, 'runs.jsonl', '{"turns":1}\n{"at":"20');
    const deps = { folder, spine, clock: new FakeClock() };
    await noteTrouble(deps, await spine.get(ID), 'lock');
    expect(await read()).toMatchObject([{ turns: 1 }, { stage: 'intake', trouble: 'lock' }]);
  });
});
