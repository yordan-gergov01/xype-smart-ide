import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { GateRun } from '#spine/gate.ts';
import { requestSpecChanges } from '#spine/owner-decisions.ts';
import { SAMPLE_SPEC } from '#spine/testing/fake-agents.ts';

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
  const TEST_FILE = 'src/x.property.test.ts';
  const withTest = (body: string): string =>
    SAMPLE_SPEC.replace(
      'None: the sample has no library.',
      `\`\`\`ts file=${TEST_FILE}\n${body}\n\`\`\``,
    );

  it("commits the approved property tests first and puts back the builder's changes to them", async () => {
    const seen: string[] = [];
    const { trees } = await throughApproval({
      answers: { 'spec-writer': [withTest('approved();')] },
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent !== 'builder') return;
          seen.push(await readFile(join(cwd, TEST_FILE), 'utf8'));
          await writeFile(join(cwd, TEST_FILE), 'weaker();\n');
        },
      },
    });
    expect(seen).toEqual(['approved();\n']);
    const head = await trees.head(await trees.ensure('issue-5', await trees.projectHead()));
    expect(await trees.readAtBase(head, TEST_FILE)).toBe('approved();\n');
  });

  it('runs the gate on a clean checkout, without what the builder left ignored', async () => {
    const found: string[] = [];
    const parts = await factory({
      agents: {
        builderFiles: () => ({ '.gitignore': '.factory/jobs/\nbuilt/\n', 'built/a.js': 'x\n' }),
      },
    });
    const gate = {
      run: async (run: GateRun, signal: AbortSignal) => {
        found.push(...(await readdir(run.cwd)));
        return parts.gate.run(run, signal);
      },
    };
    const orchestrator = parts.withGate(gate);
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    await approve();
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(found).toContain('README.md');
    expect(found).not.toContain('built');
  });

  it('goes on to the gate when a repeated build has nothing left to change', async () => {
    const { job, runner } = await throughApproval({
      agents: { builderFiles: () => ({ 'src/a.ts': 'x\n' }) },
      gate: ['fail', 'pass'],
    });
    expect(job.stage).toBe('merge');
    expect(agentsRun(runner).filter((name) => name === 'builder')).toHaveLength(2);
  });

  it('fails a build that adds nothing to the approved tests, and tells the next one', async () => {
    const { job, orchestrator, agents } = await throughApproval({
      answers: { 'spec-writer': [withTest('approved();')] },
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
      answers: { 'spec-writer': [SAMPLE_SPEC, withTest('second();')] },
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
    expect(paths).toEqual(['src/change-4.ts', TEST_FILE]);
  });
});
