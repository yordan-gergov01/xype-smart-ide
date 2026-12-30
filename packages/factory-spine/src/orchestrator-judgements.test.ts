import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LensTally } from '#spine/review-docs.ts';
import { sampleAnswers, SAMPLE_CHANGES, SAMPLE_PASS } from '#spine/testing/fake-agents.ts';
import {
  spine,
  throughApproval,
  useSampleFactory,
  type Setup,
} from '#spine/testing/orchestrator-harness.ts';

useSampleFactory();
afterEach(() => vi.restoreAllMocks());

/** Runs a job and says what the observer was told of findings and of documents. */
async function told(setup: Setup) {
  const settled = vi.spyOn(spine.observer, 'settled');
  const answered = vi.spyOn(spine.observer, 'answered');
  await throughApproval(setup);
  return {
    settled: settled.mock.calls.map(([job, tally]) => [job.reviewRound, tally]),
    answers: (agent: string) =>
      answered.mock.calls.filter(([, a]) => a.agent === agent).map(([, a]) => a.accepted),
  };
}

const tally = (lens: LensTally['lens'], more: Partial<LensTally> = {}): LensTally => ({
  ...{ lens, blockers: 0, majors: 0, minors: 0, refuted: 0 },
  ...more,
});

describe('what the hub is told of judgements', { timeout: 120_000 }, () => {
  it('counts the findings of each lens, also of one that found nothing', async () => {
    const { settled, answers } = await told({});
    expect(settled).toEqual([
      [1, tally('code')],
      [1, tally('tests')],
    ]);
    expect([answers('intake'), answers('reviewer-code'), answers('refuter')]).toEqual([
      [true],
      [true],
      [],
    ]);
  });

  it('says which findings the refuter rejected', async () => {
    const { settled } = await told({
      answers: { 'reviewer-tests': [SAMPLE_CHANGES], refuter: [sampleAnswers('refuted', 'tests')] },
    });
    expect(settled).toEqual([
      [1, tally('code')],
      [1, tally('tests', { majors: 1, refuted: 1 })],
    ]);
  });

  it('says nothing of findings nobody answered, and that both answers were refused', async () => {
    const { settled, answers } = await told({
      answers: { 'reviewer-tests': [SAMPLE_CHANGES], refuter: ['VERDICT: PASS\n'] },
    });
    expect(settled).toEqual([]);
    expect(answers('refuter')).toEqual([false, false]);
  });

  it('tells a refused document from the one after it', async () => {
    const wrong = SAMPLE_CHANGES.replace('CHANGES', 'BAD');
    const { answers } = await told({ answers: { 'reviewer-code': [wrong, SAMPLE_PASS] } });
    expect(answers('reviewer-code')).toEqual([false, true]);
  });
});
