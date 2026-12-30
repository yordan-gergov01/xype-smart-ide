import { describe, expect, it } from 'vitest';

import { parseFactoryConfig } from '#spine/factory-config.ts';
import { allowedFor, leftOf, usageOf, usageText, usedUpLimit } from '#spine/job-usage.ts';
import { newJob } from '#spine/job.ts';
import { defaultConfig } from 'factory-pack';

const text = (...lines: object[]): string => lines.map((l) => `${JSON.stringify(l)}\n`).join('');
const BEGAN = { began: true, run: 'a', maxTurns: 100, maxBudgetUsd: 10, maxMs: 5 };

describe('what a job used', () => {
  it('adds up its agents and the time of its checks, also from before runs had an id', () => {
    const runs = text(
      { agent: 'intake', turns: 5, costUsd: 0.5, durationMs: 60_000 },
      BEGAN,
      { run: 'a', turns: 20, costUsd: 2, durationMs: 120_000 },
      { stage: 'gate', checks: 'failed', durationMs: 30_000 },
    );
    expect(usageOf(runs)).toEqual({ turns: 25, costUsd: 2.5, ms: 210_000 });
  });

  it('counts a run that broke off with what was seen, and one that was killed in full', () => {
    const broke = { run: 'a', end: 'broke-off', countedTurns: 7, countedUsd: 0.7, durationMs: 1 };
    expect(usageOf(text(BEGAN, broke))).toEqual({ turns: 7, costUsd: 0.7, ms: 1 });
    expect(usageOf(text(BEGAN))).toEqual({ turns: 100, costUsd: 10, ms: 5 });
    // Only the one that works now is left out.
    const now = { ...BEGAN, run: 'b' };
    expect(usageOf(text(BEGAN, now), { running: true }).turns).toBe(100);
  });

  it('is measured against the limits once, and once more per yes of a person', () => {
    const { job: limits } = parseFactoryConfig(JSON.stringify(defaultConfig()));
    const job = newJob(5, new Date(0));
    const once = allowedFor(job, limits);
    expect(once).toEqual({ turns: 600, costUsd: 60, ms: 480 * 60_000 });
    const raised = {
      at: job.createdAt,
      event: 'limit.raised',
      actor: 'human',
      from: 'build',
      to: 'build',
      status: 'active',
    } as const;
    expect(allowedFor({ ...job, history: [raised] }, limits).turns).toBe(1200);
    const used = { turns: 599, costUsd: 59.996, ms: 90_000 };
    expect(usageText(used, once)).toBe('599 of 600 turns, $60.00 of $60.00, 2 of 480 minutes');
    expect(usedUpLimit(leftOf(once, used))).toBe('budget');
    expect(usedUpLimit(leftOf(once, { ...used, costUsd: 1 }))).toBeUndefined();
    expect(usedUpLimit(leftOf(once, { turns: 700, costUsd: 0, ms: 0 }))).toBe('turns');
    expect(usedUpLimit(leftOf(once, { turns: 0, costUsd: 0, ms: 9e9 }))).toBe('working time');
  });
});
