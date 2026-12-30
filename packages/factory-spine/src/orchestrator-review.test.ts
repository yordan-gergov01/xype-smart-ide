import { describe, expect, it } from 'vitest';

import {
  agentsRun,
  factory,
  folder,
  lines,
  live,
  approve,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import { sampleAnswers, SAMPLE_CHANGES, SAMPLE_PASS } from '#spine/testing/fake-agents.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import { repo } from '#spine/testing/orchestrator-harness.ts';

useSampleFactory();

/** A change the pack's rules put on the medium band. */
const MEDIUM = { builderFiles: () => ({ 'package.json': '{}\n' }) };

// Real git on Windows is slow under a parallel test run.
describe('the review and risk stages', { timeout: 120_000 }, () => {
  it('sends upheld changes back to build and needs a person after round two', async () => {
    const { job, runner, agents } = await throughApproval({
      answers: { 'reviewer-code': [SAMPLE_CHANGES], refuter: [sampleAnswers('stands', 'code')] },
    });
    expect(agents.inputs.get('builder')?.[1]).toEqual([
      'project-docs.md',
      'review',
      'review/refute.md',
      'review/review-code.md',
      'review/review-tests.md',
      'spec.md',
      'tests.md',
    ]);
    expect([job.stage, job.status, job.reviewRound]).toEqual(['review', 'needs-human', 2]);
    expect(agentsRun(runner).filter((a) => a === 'builder')).toHaveLength(2);
    expect(await folder.read('issue-5', 'round-2/refute.md')).toMatch(/^VERDICT: CHANGES/);
    const refuter = agents.inputs.get('refuter') ?? [];
    expect(refuter.flat()).not.toContain('review/refute.md');
    expect(refuter[0]).toContain('changes.diff');
    // The second round sees what the first one said.
    expect(agents.inputs.get('reviewer-code')?.[1]).toContain('previous/refute.md');
  });

  it('passes a review whose findings the refuter refutes', async () => {
    const { job } = await throughApproval({
      answers: { 'reviewer-tests': [SAMPLE_CHANGES], refuter: [sampleAnswers('refuted', 'tests')] },
    });
    expect([job.stage, job.riskBand]).toEqual(['merge', 'low']);
  });

  it('puts a refuted security finding before a person as high risk', async () => {
    const { job, agents } = await throughApproval({
      answers: {
        'reviewer-security': [SAMPLE_CHANGES],
        refuter: [sampleAnswers('refuted', 'security')],
      },
      agents: MEDIUM,
    });
    expect([job.stage, job.ruleBand, job.riskBand]).toEqual(['merge', 'medium', 'high']);
    expect(agents.inputs.get('risk-assessor')?.[0]).toContain('contested.md');
    expect(await folder.read('issue-5', 'contested.md')).toContain('security F1 (major)');
  });

  it('adds the ux lens on the medium band when a screen changed', async () => {
    const { runner } = await throughApproval({
      agents: { builderFiles: () => ({ 'package.json': '{}\n', 'src/View.tsx': 'x\n' }) },
    });
    const reviewers = agentsRun(runner).filter((name) => name.startsWith('reviewer-'));
    expect(reviewers).toEqual([
      'reviewer-code',
      'reviewer-tests',
      'reviewer-security',
      'reviewer-ux',
    ]);
  });

  const LACKS_P1 = SAMPLE_PASS.replace(/- P1.*\n/, '');

  it('asks once more, with the reason, for a review that leaves a criterion out', async () => {
    const { job, agents, runner } = await throughApproval({
      answers: { 'reviewer-tests': [LACKS_P1, SAMPLE_PASS] },
    });
    expect(job.stage).toBe('merge');
    expect(lines.some((l) => /about P1; asking the reviewer-tests once more/.test(l))).toBe(true);
    const inputs = agents.inputs.get('reviewer-tests') ?? [];
    for (const name of ['last-problem.md', 'last-answer.md']) {
      expect(inputs.map((names) => names.includes(name))).toEqual([false, true]);
    }
    expect(agentsRun(runner).filter((name) => name === 'reviewer-code')).toHaveLength(1);
  });

  it('gives an agent its answer back when only the first line was wrong', async () => {
    const { job, agents } = await throughApproval({
      answers: { 'reviewer-code': [SAMPLE_CHANGES.replace('CHANGES', 'BAD'), SAMPLE_PASS] },
    });
    expect(job.stage).toBe('merge');
    expect(agents.inputs.get('reviewer-code')?.[1]).toContain('last-answer.md');
  });

  it('fails the stage when the second try is refused too', async () => {
    const { job } = await throughApproval({
      answers: { 'reviewer-tests': [LACKS_P1] },
    });
    expect([job.stage, job.status]).toEqual(['review', 'needs-human']);
  });

  it('builds and reviews once more when a person resumes after the last round', async () => {
    const stands = sampleAnswers('stands', 'code');
    const { orchestrator, agents, job } = await throughApproval({
      answers: {
        'reviewer-code': [SAMPLE_CHANGES, SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: [stands],
      },
    });
    expect([job.stage, job.status]).toEqual(['review', 'needs-human']);
    expect(lines.some((l) => l.includes('findings still stand; resume issue-5'))).toBe(true);
    await spine.decide('issue-5', { type: 'resume' });
    const after = await orchestrator.run('issue-5', live());
    expect([after.stage, after.reviewRound]).toEqual(['merge', 2]);
    expect(agents.inputs.get('builder')?.[2]).toContain('review/review-code.md');
    expect(agents.inputs.get('reviewer-code')?.[2]).toContain('previous/refute.md');
  });

  it('fails a build that leaves the reviewed commit as it was', async () => {
    const { job, agents } = await throughApproval({
      answers: { 'reviewer-code': [SAMPLE_CHANGES], refuter: [sampleAnswers('stands', 'code')] },
      agents: { builderFiles: () => ({ 'src/a.ts': 'x\n' }) },
    });
    expect([job.stage, job.status, job.reviewRound]).toEqual(['build', 'needs-human', 1]);
    expect(agents.inputs.get('reviewer-code')).toHaveLength(1);
  });

  it('keeps a contested finding when the review runs again', async () => {
    const { orchestrator, job } = await throughApproval({
      answers: {
        'reviewer-security': [SAMPLE_CHANGES, SAMPLE_PASS],
        refuter: ['VERDICT: PASS\n'],
      },
      agents: MEDIUM,
    });
    // The refuter's document was refused twice, after security had raised a finding.
    expect([job.stage, job.status]).toEqual(['review', 'needs-human']);
    await spine.decide('issue-5', { type: 'resume' });
    const after = await orchestrator.run('issue-5', live());
    expect([after.stage, after.riskBand]).toEqual(['merge', 'high']);
  });

  it('runs the deep checks after the checks from the medium band on', async () => {
    await commitFiles(repo, { '.factory/deep-checks.sh': 'exit 0\n' });
    const parts = await factory({ agents: MEDIUM, gate: ['pass', 'fail', 'pass'] });
    await spine.create(5);
    await parts.orchestrator.run('issue-5', live());
    await approve();
    const job = await parts.orchestrator.run('issue-5', live());
    expect(job.stage).toBe('merge');
    expect(job.history.filter((h) => h.event === 'gate.failed')).toHaveLength(1);
    const names = parts.gate.runs.map((run) => run.checksFile.split(/[\\/]/).at(-1));
    expect(names).toEqual(['checks.sh', 'deep-checks.sh', 'checks.sh', 'deep-checks.sh']);
    expect(parts.gate.runs[1]?.band).toBe('medium');
    expect(await folder.read('issue-5', 'gate.log')).toContain('--- deep checks ---');
  });

  it('does not count the template of the deep checks as checks', async () => {
    // The sample project has the pack's overlay as `init` wrote it.
    const { gate, host, job } = await throughApproval({ agents: MEDIUM });
    expect([job.stage, job.ruleBand, gate.runs.length]).toEqual(['merge', 'medium', 1]);
    const body = host.pulls[0]?.body ?? '';
    expect(body).toContain('The project has no deep checks.');
    expect(body).not.toContain('deep checks passed');
  });

  it('leaves the deep checks out on the low band', async () => {
    await commitFiles(repo, { '.factory/deep-checks.sh': 'exit 1\n' });
    const { gate, job } = await throughApproval();
    expect([job.stage, gate.runs.length]).toEqual(['merge', 1]);
  });
});
