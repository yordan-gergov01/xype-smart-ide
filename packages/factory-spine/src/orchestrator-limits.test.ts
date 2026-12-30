import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

import { defaultConfig } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { integrityScope } from '#spine/cut-off-steps.ts';
import { GateAbortedError, RunnerAbortedError, StageOutputError } from '#spine/errors.ts';
import type { GateResult, GateRunner } from '#spine/gate.ts';
import { takeSnapshot } from '#spine/integrity.ts';
import { markOf, StepRecord } from '#spine/step-record.ts';
import { jobUsage } from '#spine/job-usage.ts';
import { allowMore, checkAgain, requestSpecChanges } from '#spine/owner-decisions.ts';
import {
  agentsRun,
  approve,
  factory,
  folder,
  lines,
  live,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';

const ID = 'issue-5';
const withJob = (job: object) => (): Readonly<Record<string, string>> => ({
  '.factory/config.json': JSON.stringify({
    ...defaultConfig(),
    job: { ...defaultConfig().job, ...job },
  }),
});

const problem = async (): Promise<string> => (await folder.read(ID, 'last-problem.md')) ?? '';
const where = async (): Promise<string[]> => {
  const { stage, status, history } = await spine.get(ID);
  return [stage, status, history.at(-1)?.event ?? ''];
};
const TIMED_OUT: GateResult = {
  passed: false,
  exitCode: null,
  timedOut: true,
  durationMs: 1,
  log: '',
};
const builds = (parts: { runner: Parameters<typeof agentsRun>[0] }): number =>
  agentsRun(parts.runner).filter((name) => name === 'builder').length;

describe('small limits of a job', { timeout: 120_000 }, () => {
  useSampleFactory(withJob({ max_turns: 2 }));

  it('hold however often its runs are stopped, until a person allows more', async () => {
    const { orchestrator, runner } = await factory({ recording: 'slow' });
    await spine.create(5);
    const stopped = async (): Promise<void> => {
      const stop = new AbortController();
      const before = runner.runs.length;
      const ended = orchestrator.run(ID, stop.signal);
      while (runner.runs.length === before) await new Promise((done) => setTimeout(done, 5));
      stop.abort();
      await expect(ended).rejects.toBeInstanceOf(RunnerAbortedError);
    };
    await stopped();
    expect(runner.runs.at(-1)?.maxTurns).toBe(2);
    await stopped();
    // What is left bounds the agent itself.
    expect(runner.runs.at(-1)?.maxTurns).toBe(1);
    await orchestrator.run(ID, live());
    expect(runner.runs).toHaveLength(2);
    expect(await where()).toEqual(['intake', 'needs-human', 'limit.reached']);
    expect(await problem()).toContain('2 of 2 turns');
    expect(lines.join('\n')).toContain(`allow-more ${ID}`);
    await expect(spine.decide(ID, { type: 'resume' })).rejects.toThrow('used up its limits');
    await allowMore(spine, folder, ID);
    expect((await jobUsage(folder, await spine.get(ID)))?.allowed.turns).toBe(4);
    await stopped();
    expect(runner.runs.at(-1)?.maxTurns).toBe(2);
  });
});

describe('a job with less left than a stage may use', { timeout: 120_000 }, () => {
  useSampleFactory(withJob({ max_turns: 2 }));

  it('is at its limit when an agent used that up', async () => {
    const { orchestrator, runner } = await factory({ recording: 'max-turns' });
    await spine.create(5);
    await orchestrator.run(ID, live());
    expect(runner.runs[0]?.maxTurns).toBe(2);
    expect(await where()).toEqual(['intake', 'needs-human', 'limit.reached']);
  });
});

describe('checks that run out of time', { timeout: 120_000 }, () => {
  useSampleFactory(withJob({ max_minutes: 10 }));

  it.each([
    ['of the job reach its limit', 11, 'limit.reached'],
    ['of the install only do not', 5, 'stage.failed'],
  ])('%s', async (_, minutes, event) => {
    let now = Date.parse('2026-12-30T10:00:00Z');
    const clock = { now: () => new Date(now) };
    const parts = await factory({ clock });
    await spine.create(5);
    await parts.orchestrator.run(ID, live());
    await approve();
    const gate: GateRunner = {
      run: () => {
        now += minutes * 60_000;
        return Promise.resolve(TIMED_OUT);
      },
    };
    await parts.withGate(gate).run(ID, live());
    expect(await where()).toEqual(['gate', 'needs-human', event]);
  });
});

describe('a job with little left', { timeout: 120_000 }, () => {
  useSampleFactory(withJob({ max_turns: 20, max_minutes: 1 }));

  it('is not at its limit when an agent used up what its stage may spend', async () => {
    const { orchestrator, runner } = await factory({ recording: 'budget' });
    await spine.create(5);
    await orchestrator.run(ID, live());
    expect(runner.runs[0]?.maxTurns).toBe(20);
    expect(await where()).toEqual(['intake', 'needs-human', 'stage.failed']);
  });

  it('stops an agent when its time is over', async () => {
    const { orchestrator } = await factory({ recording: 'slow' });
    await spine.create(5);
    await folder.write(ID, 'runs.jsonl', '{"durationMs":59900}\n');
    await orchestrator.run(ID, live());
    expect(await where()).toEqual(['intake', 'needs-human', 'limit.reached']);
  });

  it('counts a run that was killed, also behind a line that was cut off', async () => {
    const { orchestrator, runner } = await factory();
    await spine.create(5);
    const killed = '{"began":true,"run":"a","maxTurns":20,"maxBudgetUsd":1,"maxMs":1}';
    await folder.write(ID, 'runs.jsonl', `${killed}\n{"at":"20`);
    await orchestrator.run(ID, live());
    expect(runner.runs).toEqual([]);
    expect(await where()).toEqual(['intake', 'needs-human', 'limit.reached']);
  });

  it('is held when what it used was made less while nobody watched', async () => {
    const { orchestrator, trees } = await factory();
    await spine.create(5);
    await folder.write(ID, 'runs.jsonl', '{"turns":19}\n');
    const record = trees.recordPath(ID);
    await mkdir(dirname(record), { recursive: true });
    const before = await takeSnapshot(
      integrityScope({ trees, folder, report: () => undefined }, ID),
    );
    await new StepRecord(record).save(before, new Map(), markOf('{"turns":19}\n'));
    await folder.write(ID, 'runs.jsonl', '{"turns":1}\n');
    await expect(orchestrator.run(ID, live())).rejects.toThrow('runs.jsonl');
  });
});

describe('the line of a run in progress', { timeout: 120_000 }, () => {
  useSampleFactory();

  it('is part of what must still be there should the spine be killed', async () => {
    let covered: boolean | undefined;
    const sideEffect = async (): Promise<void> => {
      const runs = (await folder.read(ID, 'runs.jsonl')) ?? '';
      const record = await readFile(parts.trees.recordPath(ID), 'utf8');
      covered ??= runs !== '' && record.includes(markOf(runs).digest);
    };
    const parts = await factory({ agents: { sideEffect } });
    await spine.create(5);
    await parts.orchestrator.run(ID, live());
    expect(covered).toBe(true);
  });
});

describe('the limits of a job', { timeout: 120_000 }, () => {
  useSampleFactory();

  it('are not started anew by a new spec', async () => {
    const { orchestrator } = await throughApproval({ gate: ['fail', 'fail'] });
    const before = await jobUsage(folder, await spine.get(ID));
    await requestSpecChanges(spine, folder, ID, 'Smaller.');
    await orchestrator.run(ID, live());
    const after = await jobUsage(folder, await spine.get(ID));
    expect(after?.allowed).toEqual(before?.allowed);
    expect(after?.used.turns).toBeGreaterThan(before?.used.turns ?? Infinity);
  });

  it('count an agent that makes no progress, which stops for a person', async () => {
    const { orchestrator, runner } = await factory({ recording: 'repeats' });
    await spine.create(5);
    await orchestrator.run(ID, live());
    expect(await where()).toEqual(['intake', 'needs-human', 'stage.failed']);
    expect(await problem()).toContain('no progress');
    expect(runner.runs).toHaveLength(1);
    const usage = await jobUsage(folder, await spine.get(ID));
    expect(usage?.used.turns).toBeGreaterThanOrEqual(8);
  });
});

describe('failed checks', { timeout: 120_000 }, () => {
  useSampleFactory();

  it('are not compared with themselves after a run that ended before it said so', async () => {
    const parts = await factory({ gate: ['fail', 'fail', 'pass'] });
    await spine.create(5);
    await parts.orchestrator.run(ID, live());
    await approve();
    let calls = 0;
    const ends: GateRunner = {
      run: (gate, signal) =>
        (calls += 1) === 1
          ? parts.gate.run(gate, signal)
          : Promise.reject(new GateAbortedError('ended')),
    };
    await expect(parts.withGate(ends).run(ID, live())).rejects.toThrow('ended');
    const { stage, history } = await spine.get(ID);
    expect(stage).toBe('gate');
    // The second failure was written down, and the program ended before its event.
    const [head = '', code = ''] = ((await folder.read(ID, 'gate-failed-at')) ?? '').split(' ');
    await folder.write(ID, 'gate-failed-at', `${head} ${code} ${String(history.length)}\n`);
    expect((await parts.orchestrator.run(ID, live())).stage).toBe('merge');
    expect(builds(parts)).toBe(3);
  });

  it('leave no sign-in value in the reason a person reads', async () => {
    const token = `ghp_${'a'.repeat(36)}`;
    const sideEffect = (): Promise<void> => Promise.reject(new StageOutputError(`no ${token}`));
    const { orchestrator } = await factory({ agents: { sideEffect } });
    await spine.create(5);
    await orchestrator.run(ID, live());
    expect(await problem()).toContain('withheld');
    expect(await problem()).not.toContain(token);
  });

  it('get three corrections, then a person', async () => {
    const parts = await throughApproval({ gate: ['fail', 'fail-2', 'fail-3', 'fail-4', 'pass'] });
    expect(await where()).toEqual(['gate', 'needs-human', 'stage.failed']);
    expect([builds(parts), parts.gate.runs.length]).toEqual([4, 4]);
    expect(await problem()).toContain('after 3 corrections');
    // The person has them run once more, which pays for no build.
    await spine.decide(ID, { type: 'resume' });
    expect((await parts.orchestrator.run(ID, live())).stage).toBe('merge');
    expect(builds(parts)).toBe(4);
    expect(await problem()).toBe('');
  });

  it('go to a person at once when a build changed nothing about them', async () => {
    const parts = await throughApproval({ gate: ['fail'] });
    expect(await where()).toEqual(['gate', 'needs-human', 'stage.failed']);
    expect(builds(parts)).toBe(2);
    expect(await problem()).toContain('in the same way');
  });

  it('that ran out of time are not the builder’s to mend', async () => {
    const parts = await throughApproval({ gate: ['fail', 'pass'] });
    expect(parts.job.stage).toBe('merge');
    const slow: GateRunner = { run: () => Promise.resolve(TIMED_OUT) };
    await requestSpecChanges(spine, folder, ID, 'Smaller.');
    const orchestrator = parts.withGate(slow);
    await orchestrator.run(ID, live());
    await approve();
    const before = builds(parts);
    await orchestrator.run(ID, live());
    expect(await where()).toEqual(['gate', 'needs-human', 'stage.failed']);
    expect(await problem()).toContain('ran out of time');
    expect(builds(parts)).toBe(before + 1);
  });

  it('can be run again without a build, and leave out what a stopped build did', async () => {
    const stop = new AbortController();
    let calls = 0;
    const setup = {
      gate: ['fail', 'pass'] as const,
      agents: {
        builderFiles: (call: number) => ({ [`src/b${String(call)}.ts`]: 'x\n' }),
        sideEffect: (agent: string): Promise<void> => {
          if (agent !== 'builder' || (calls += 1) < 2) return Promise.resolve();
          stop.abort();
          return Promise.reject(new RunnerAbortedError('stopped'));
        },
      },
    };
    const parts = await factory(setup);
    await spine.create(5);
    await parts.orchestrator.run(ID, live());
    await approve();
    await expect(parts.orchestrator.run(ID, stop.signal)).rejects.toThrow('stopped');
    expect(await where()).toEqual(['build', 'active', 'gate.failed']);
    await checkAgain(spine, folder, ID);
    expect((await parts.orchestrator.run(ID, live())).stage).toBe('merge');
    expect(calls).toBe(2);
    const base = await parts.trees.projectHead();
    const tree = await parts.trees.ensure(ID, base);
    expect(await parts.trees.changedPaths(tree, base)).toEqual(['src/b1.ts']);
    await rm(tree.path, { recursive: true, force: true });
  });
});
