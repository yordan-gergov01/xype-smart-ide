import { access, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { requestSpecChanges } from '#spine/owner-decisions.ts';
import {
  SAMPLE_CHANGES,
  SAMPLE_DISPUTE,
  SAMPLE_NO_TESTS,
  SAMPLE_PASS,
  SAMPLE_TESTS,
  sampleAnswers,
} from '#spine/testing/fake-agents.ts';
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
import type { Worktrees } from '#spine/worktrees.ts';

const KNOWN = 'src/known.test.ts';
useSampleFactory(() => ({ [KNOWN]: 'strict\n' }));

const TEST = 'src/w.test.ts';
const WRITES = { 'test-writer': [SAMPLE_TESTS] };
const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** The files of the job's branch and what is in them. */
async function branch(trees: Worktrees) {
  const base = await trees.projectHead();
  const tree = await trees.ensure('issue-5', base);
  const head = await trees.head(tree);
  return {
    paths: await trees.changedPaths(tree, base),
    text: (path: string) => trees.readAtBase(head, path),
  };
}

// Real git on Windows is slow under a parallel test run.
describe('independent tests', { timeout: 120_000 }, () => {
  it('come from the issue and the spec before the build, which cannot change them', async () => {
    const seen: string[] = [];
    const { job, trees, runner, agents } = await throughApproval({
      answers: WRITES,
      agents: {
        testFiles: () => ({ [TEST]: 'strict();\n', 'src/w2.test.ts': 'strict();\n' }),
        sideEffect: async (agent, cwd) => {
          if (agent !== 'builder') return;
          seen.push(await readFile(join(cwd, TEST), 'utf8'));
          await writeFile(join(cwd, TEST), 'weaker();\n');
          await rm(join(cwd, 'src/w2.test.ts'));
        },
      },
    });
    expect(job.stage).toBe('merge');
    expect(agentsRun(runner).slice(2, 4)).toEqual(['test-writer', 'builder']);
    expect(agents.inputs.get('test-writer')).toEqual([['issue.md', 'project-docs.md', 'spec.md']]);
    expect(agents.inputs.get('builder')?.[0]).toContain('tests.md');
    expect(agents.inputs.get('builder')?.[0]).not.toContain('issue.md');
    expect(agents.inputs.get('reviewer-tests')?.[0]).toContain('tests.md');
    expect(agents.inputs.get('reviewer-code')?.[0]).not.toContain('tests.md');
    expect(seen).toEqual(['strict();\n']);
    const { text } = await branch(trees);
    expect(await text(TEST)).toBe('strict();\n');
    expect(await text('src/w2.test.ts')).toBe('strict();\n');
    expect(await folder.read('issue-5', 'evidence.md')).toContain(TEST);
  });

  it('may only touch test files; another file is refused once, then stops the job', async () => {
    const { job, runner } = await throughApproval({
      answers: WRITES,
      agents: { testFiles: () => ({ [TEST]: 'x\n', 'src/w.ts': 'x\n' }) },
    });
    expect([job.stage, job.status]).toEqual(['tests', 'needs-human']);
    expect(agentsRun(runner).filter((name) => name === 'test-writer')).toHaveLength(2);
    expect(await folder.read('issue-5', 'problem-test-writer.md')).toContain('src/w.ts');
  });

  it.each([
    ['WRITTEN without a file', SAMPLE_TESTS, {}],
    ['NONE next to a file', SAMPLE_NO_TESTS, { [TEST]: 'x\n' }],
    ['a criterion without a word', SAMPLE_TESTS.replace('- P1', '- P9'), { [TEST]: 'x\n' }],
  ])('refuses an answer that says %s', async (_name, answer, files) => {
    const { job } = await throughApproval({
      answers: { 'test-writer': [answer] },
      agents: { testFiles: () => files },
    });
    expect([job.stage, job.status]).toEqual(['tests', 'needs-human']);
  });

  it('are written again after a dispute, without the build in sight', async () => {
    const sight: boolean[] = [];
    const { job, trees, agents } = await throughApproval({
      answers: {
        'test-writer': [SAMPLE_TESTS, `${SAMPLE_TESTS}\n## Dispute\n\nCorrected.\n`],
        builder: [SAMPLE_DISPUTE, 'Notes.\n'],
      },
      agents: {
        testFiles: (call) =>
          call === 1 ? { [TEST]: 'one\n', 'src/old.test.ts': 'one\n' } : { [TEST]: 'two\n' },
        sideEffect: async (agent, cwd) => {
          if (agent !== 'test-writer') return;
          sight.push(await exists(join(cwd, 'src/change-1.ts')));
          if (sight.length === 2) await rm(join(cwd, 'src/old.test.ts'));
        },
      },
    });
    expect(job.stage).toBe('merge');
    expect(sight).toEqual([false, false]);
    const again = agents.inputs.get('test-writer')?.[1];
    expect(again).toEqual(expect.arrayContaining(['dispute.md', 'previous-tests.md']));
    const { paths, text } = await branch(trees);
    // The first build's work stays, and a test the writer dropped is gone.
    expect(paths).toEqual(['src/change-1.ts', 'src/change-2.ts', TEST]);
    expect(await text(TEST)).toBe('two\n');
  });

  it('go to a person when the builder refuses them again', async () => {
    const { job, runner, orchestrator } = await throughApproval({
      answers: {
        'test-writer': [SAMPLE_TESTS, `${SAMPLE_TESTS}\n## Dispute\n\nIt stays.\n`],
        builder: [SAMPLE_DISPUTE, SAMPLE_DISPUTE, 'Notes.\n'],
      },
      agents: { testFiles: () => ({ [TEST]: 'x\n' }) },
    });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
    expect(agentsRun(runner).filter((name) => name === 'test-writer')).toHaveLength(2);
    await spine.decide('issue-5', { type: 'resume' });
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
  });

  it('are mended by their writer after a review, and code findings still reach the builder', async () => {
    const told: string[] = [];
    const { job, agents } = await throughApproval({
      answers: {
        ...WRITES,
        'reviewer-code': [SAMPLE_CHANGES, SAMPLE_PASS],
        'reviewer-tests': [SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: [sampleAnswers('stands', 'code', 'tests')],
      },
      agents: {
        testFiles: (call) => ({ [TEST]: `${String(call)}\n` }),
        sideEffect: async (agent, cwd) => {
          const refuted = join(cwd, '.xype-in/review/refute.md');
          if (agent === 'test-writer' && (await exists(refuted)))
            told.push(await readFile(refuted, 'utf8'));
        },
      },
    });
    expect(told).toEqual(['### tests F1: stands\n\nSample reason.\n']);
    expect(job.history.map((entry) => entry.event)).toContain('review.tests-weak');
    expect(job.stage).toBe('merge');
    const again = agents.inputs.get('test-writer')?.[1];
    expect(again).toContain('review/review-tests.md');
    expect(again).not.toContain('review/review-code.md');
    expect(agents.inputs.get('builder')?.[1]).toContain('review/review-code.md');
  });

  it('do not hide that the builder ignored a finding about its code', async () => {
    const setup = (code: string) => ({
      answers: {
        ...WRITES,
        'reviewer-code': [code, SAMPLE_PASS],
        'reviewer-tests': [SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: [sampleAnswers('stands', ...(code === SAMPLE_PASS ? [] : ['code']), 'tests')],
      },
      agents: {
        testFiles: (call: number) => ({ [TEST]: `${String(call)}\n` }),
        builderFiles: () => ({ 'src/a.ts': 'x\n' }),
      },
    });
    const { job } = await throughApproval(setup(SAMPLE_CHANGES));
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
    expect(await folder.read('issue-5', 'build-problem.md')).toContain('nothing after the review');
  });

  it('let a build that settled the findings and then disputed go on without more', async () => {
    const { job } = await throughApproval({
      answers: {
        'test-writer': [SAMPLE_TESTS, `${SAMPLE_TESTS}\n## Dispute\n\nIt stays.\n`],
        builder: ['Notes.\n', SAMPLE_DISPUTE, 'Notes.\n'],
        'reviewer-code': [SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: [sampleAnswers('stands', 'code')],
      },
      agents: {
        testFiles: () => ({ [TEST]: 'x\n' }),
        builderFiles: (call) => ({ 'src/a.ts': call === 1 ? 'bug\n' : 'fixed\n' }),
      },
    });
    expect(job.stage).toBe('merge');
  });

  it('let a build dispute after its fix failed the checks, without another change', async () => {
    const { job } = await throughApproval({
      answers: {
        'test-writer': [SAMPLE_TESTS, `${SAMPLE_TESTS}\n## Dispute\n\nIt stays.\n`],
        builder: ['Notes.\n', 'Notes.\n', SAMPLE_DISPUTE, 'Notes.\n'],
        'reviewer-code': [SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: [sampleAnswers('stands', 'code')],
      },
      agents: {
        testFiles: () => ({ [TEST]: 'x\n' }),
        builderFiles: (call) => ({ 'src/a.ts': call === 1 ? 'bug\n' : 'fixed\n' }),
      },
      gate: ['pass', 'fail', 'pass'],
    });
    expect(job.stage).toBe('merge');
  });

  it('may leave out what no test can show, and the pull request says so', async () => {
    const untestable = (text: string): string =>
      text.replace(/- C1: .*/, '- C1: UNTESTABLE, only a person can judge the wording');
    const { job } = await throughApproval({
      answers: {
        'test-writer': [untestable(SAMPLE_TESTS)],
        'reviewer-tests': [untestable(SAMPLE_PASS)],
      },
      agents: { testFiles: () => ({ [TEST]: 'x\n' }) },
    });
    expect(job.stage).toBe('merge');
    expect(await folder.read('issue-5', 'evidence.md')).toContain('No test can show C1');
  });

  it('come without the last claims when a refused answer lost its files', async () => {
    const { job, orchestrator, agents } = await throughApproval({
      answers: { 'test-writer': ['TESTS: WRITTEN\n', 'TESTS: WRITTEN\n', SAMPLE_TESTS] },
      agents: { testFiles: () => ({ [TEST]: 'x\n' }) },
    });
    expect([job.stage, job.status]).toEqual(['tests', 'needs-human']);
    await spine.decide('issue-5', { type: 'resume' });
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    const [, second, third] = agents.inputs.get('test-writer') ?? [];
    expect(second).toEqual(expect.arrayContaining(['last-answer.md', 'last-problem.md']));
    expect(third).toContain('last-problem.md');
    expect(third).not.toContain('last-answer.md');
    expect(third).not.toContain('previous-tests.md');
  });

  it('need no new code when only a test was missing', async () => {
    const { job } = await throughApproval({
      answers: {
        ...WRITES,
        'reviewer-tests': [SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: [sampleAnswers('stands', 'tests')],
      },
      agents: {
        testFiles: (call) => ({ [TEST]: `${String(call)}\n` }),
        builderFiles: () => ({ 'src/a.ts': 'x\n' }),
      },
    });
    expect(job.stage).toBe('merge');
  });

  it('do not lose the build when the second writing is cut off', async () => {
    const stop = new AbortController();
    let writes = 0;
    const parts = await factory({
      answers: {
        'test-writer': [SAMPLE_TESTS, `${SAMPLE_TESTS}\n## Dispute\n\nCorrected.\n`],
        builder: [SAMPLE_DISPUTE, 'Notes.\n'],
      },
      agents: {
        testFiles: (call) => ({ [TEST]: `${String(call)}\n` }),
        sideEffect: (agent) => {
          if (agent === 'test-writer' && (writes += 1) === 2) stop.abort();
          return Promise.resolve();
        },
      },
    });
    await spine.create(5);
    await parts.orchestrator.run('issue-5', live());
    await approve();
    await expect(parts.orchestrator.run('issue-5', stop.signal)).rejects.toThrow('stopped');
    expect((await spine.get('issue-5')).stage).toBe('tests');
    expect((await parts.orchestrator.run('issue-5', live())).stage).toBe('merge');
    const { paths } = await branch(parts.trees);
    expect(paths).toEqual(['src/change-1.ts', 'src/change-2.ts', TEST]);
  });

  it('start over with a new spec', async () => {
    const { orchestrator, agents } = await throughApproval({
      answers: WRITES,
      agents: { testFiles: () => ({ [TEST]: 'x\n' }) },
      gate: ['fail', 'fail', 'fail', 'pass'],
    });
    await requestSpecChanges(spine, folder, 'issue-5', 'Smaller.');
    await orchestrator.run('issue-5', live());
    await approve();
    expect((await orchestrator.run('issue-5', live())).stage).toBe('merge');
    expect(agents.inputs.get('test-writer')?.[1]).not.toContain('previous-tests.md');
  });

  it('put a build that changes a test the project already had in the high band', async () => {
    const { job } = await throughApproval({
      agents: { builderFiles: () => ({ [KNOWN]: 'weaker\n', 'src/a.ts': 'x\n' }) },
    });
    expect(job.ruleBand).toBe('high');
    expect(await folder.read('issue-5', 'rule-band.md')).toContain('changed-test');
  });
});
