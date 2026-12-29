import { describe, expect, it } from 'vitest';

import { requestSpecChanges } from '#spine/owner-decisions.ts';
import { SAMPLE_SPEC } from '#spine/testing/fake-agents.ts';

import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import {
  agentsRun,
  approve,
  factory,
  folder,
  live,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';

useSampleFactory();

// Real git on Windows is slow under a parallel test run.
describe('a build', { timeout: 120_000 }, () => {
  it('gives the gate the committed build only, in a box made from the base', async () => {
    const { gate, trees } = await throughApproval({
      agents: {
        builderFiles: () => ({ '.gitignore': '.factory/jobs/\nbuilt/\n', 'built/a.js': 'x\n' }),
      },
    });
    const { head, base, repository, dockerfile, label } = gate.runs[0]?.order ?? {};
    expect([repository, dockerfile]).toEqual([trees.root, 'FROM node:24.24.0-bookworm\n']);
    expect(label).toBe(trees.key);
    const paths = await trees.pathsAtBase(head ?? '');
    expect(paths).toContain('README.md');
    expect(paths).not.toContain('built/a.js');
    expect(base).toBe(await trees.projectHead());
  });

  it('gives only the agents that write files a box, and closes each', async () => {
    const { runner, boxes } = await throughApproval();
    const boxed = runner.runs.filter(({ box }) => box !== undefined);
    expect(
      boxed.map(({ systemPromptFile }) => /([a-z-]+)\.md$/.exec(systemPromptFile ?? '')?.[1]),
    ).toEqual(['test-writer', 'builder']);
    expect([boxes.orders.length, boxes.left]).toEqual([2, 0]);
    expect(boxes.swept.length).toBeGreaterThan(0);
  });

  it('spends nothing when no box can be made', async () => {
    const boxes = new FakeBoxes({ missing: 'Docker does not run.' });
    const { orchestrator, runner } = await factory({ boxes });
    await spine.create(5);
    await expect(orchestrator.run('issue-5', live())).rejects.toThrow('Docker does not run.');
    expect(runner.runs).toEqual([]);
  });

  it('goes on to the gate when a repeated build has nothing left to change', async () => {
    const { job, runner } = await throughApproval({
      agents: { builderFiles: () => ({ 'src/a.ts': 'x\n' }) },
      gate: ['fail', 'pass'],
    });
    expect(job.stage).toBe('merge');
    expect(agentsRun(runner).filter((name) => name === 'builder')).toHaveLength(2);
  });

  it('fails a build that changes nothing, and tells the next one', async () => {
    const { job, orchestrator, agents } = await throughApproval({
      agents: { builderFiles: (call) => (call === 1 ? {} : { 'src/a.ts': 'x\n' }) },
    });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
    await spine.decide('issue-5', { type: 'resume' });
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(agents.inputs.get('builder')?.[1]).toContain('last-problem.md');
  });

  it('refuses to run while another job runs', async () => {
    const { orchestrator } = await factory();
    await spine.create(5);
    await spine.create(6);
    await folder.locked('issue-6', 'run.lock', async () => {
      await expect(orchestrator.run('issue-5', live())).rejects.toThrow('issue-6 is running');
    });
  });

  it('puts a change that skips a test in the high band', async () => {
    const { job } = await throughApproval({
      agents: { builderFiles: () => ({ 'src/a.test.ts': "it.skip('x', f);\n" }) },
    });
    expect(job.ruleBand).toBe('high');
    expect(await folder.read('issue-5', 'rule-band.md')).toContain('escape hatch skipped-test');
  });

  it('starts the branch over when a stuck build sends the spec back', async () => {
    const { orchestrator, trees, agents } = await throughApproval({
      answers: { 'spec-writer': [SAMPLE_SPEC, `${SAMPLE_SPEC}\nSecond.\n`] },
      gate: ['fail', 'fail', 'fail', 'pass'],
    });
    expect((await spine.get('issue-5')).status).toBe('needs-human');
    await requestSpecChanges(spine, folder, 'issue-5', 'Test it.');
    await orchestrator.run('issue-5', live());
    await approve();
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(agents.inputs.get('spec-writer')?.[1]).toContain('previous-spec.md');
    const base = await trees.projectHead();
    const paths = await trees.changedPaths(await trees.ensure('issue-5', base), base);
    expect(paths).toEqual(['src/change-4.ts']);
  });
});
