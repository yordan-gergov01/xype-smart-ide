import { describe, expect, it } from 'vitest';

import * as settings from './index.ts';

const { BOX, BROWSER, DOCUMENTS, EXPLORER, GATE, GITHUB, JOBS, PROGRAMS, PROJECT_DEFAULTS } =
  settings;

/** Every number of the settings with its place, `BOX.maxFiles`. */
function numbers(value: unknown, at: string): readonly (readonly [string, number])[] {
  if (typeof value === 'number') return [[at, value]];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([name, part]) => numbers(part, `${at}.${name}`));
}

describe('the settings', () => {
  it('are positive numbers no program can change', () => {
    for (const [name, group] of Object.entries(settings)) {
      expect(Object.isFrozen(group), name).toBe(true);
    }
    expect(Object.isFrozen(PROJECT_DEFAULTS.stages.build)).toBe(true);
    expect(Object.isFrozen(BOX.registries.Python)).toBe(true);
    const all = Object.entries(settings).flatMap(([name, group]) => numbers(group, name));
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter(([, value]) => !(value > 0 && Number.isFinite(value)))).toEqual([]);
  });

  it('fit together', () => {
    // A box outlives the longest run of the checks and the installation before them.
    expect(BOX.lifeSeconds * 1000).toBeGreaterThan(GATE.maxTimeoutMs + BOX.installTimeoutMs);
    // Claude Code gives up on a tool that is silent for half an hour.
    expect(BOX.commandTimeoutMs).toBeLessThan(30 * 60_000);
    expect(BOX.memoryShare).toBeLessThan(1);
    // A reviewer's input is never larger than its output may be.
    expect(DOCUMENTS.maxDiff).toBeLessThan(DOCUMENTS.maxAgentOutput);
    // A night's lock outlives the longest night.
    expect(EXPLORER.maxLockMs).toBeGreaterThan(EXPLORER.maxMinutes * 60_000);
    // The box cuts a log first; the gate keeps no more than it gets.
    expect(GATE.maxLog).toBeLessThanOrEqual(BOX.maxLog);
    // GitHub's own limit.
    expect(GITHUB.issuesPerPage).toBeLessThanOrEqual(100);
    expect(GATE.timeoutMs).toBeLessThanOrEqual(GATE.maxTimeoutMs);
    expect(GATE.minTimeoutMs).toBeLessThan(GATE.timeoutMs);
    expect(BROWSER.checkMs).toBeLessThanOrEqual(BROWSER.maxCheckMs);
    expect(PROGRAMS.removeWorktreeTries).toBeGreaterThanOrEqual(PROGRAMS.removeTries);
  });

  it('give a new project limits it may keep', () => {
    expect(PROJECT_DEFAULTS.review_rounds).toBeLessThanOrEqual(JOBS.maxReviewRounds);
    for (const stage of Object.values(PROJECT_DEFAULTS.stages)) {
      expect(stage.max_turns).toBeLessThanOrEqual(JOBS.maxTurns);
      expect(stage.max_budget_usd).toBeLessThanOrEqual(JOBS.maxBudgetUsd);
    }
  });

  it('pin the image of the proxy', () => {
    expect(BOX.proxyImage).toMatch(/@sha256:[0-9a-f]{64}$/);
  });
});
