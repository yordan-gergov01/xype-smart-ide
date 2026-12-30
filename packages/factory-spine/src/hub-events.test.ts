import { describe, expect, it } from 'vitest';

import { agentEvent, checksEvent, troubleEvent } from '#spine/hub-events.ts';
import type { AgentRun, EndedRun, RunFacts } from '#spine/job-observer.ts';
import { newJob } from '#spine/job.ts';

const AT = new Date('2026-12-30T10:00:00Z');
const JOB = newJob(5, AT);
const FACTS: RunFacts = { tools: { read: 2 }, busy: {}, instructions: '0123456789ab' };
const ended = (subtype: EndedRun['subtype']): AgentRun => ({
  at: AT,
  agent: 'builder',
  model: 'opus',
  result: { subtype, isError: true, numTurns: 3, durationMs: 9.6, estimatedCostUsd: 0.5 },
  facts: FACTS,
});

describe('the events of an evaluation', () => {
  it.each([
    ['no-progress', 'no_progress'],
    ['time', 'time_limit'],
    ['broke-off', 'broke_off'],
  ] as const)('call a run that ended with %s %s', (subtype, outcome) => {
    expect(agentEvent('Acme/Shop', JOB, ended(subtype))).toMatchObject({
      outcome,
      is_error: true,
      turns: 3,
      duration_ms: 10,
      estimated_cost_usd: 0.5,
    });
  });

  it('name every tool and reason, and leave out what is not known', () => {
    const event = agentEvent('Acme/Shop', JOB, ended('time'));
    expect(event).toMatchObject({
      tools: { read: 2, grep: 0, glob: 0, edit: 0, write: 0, command: 0 },
      busy: { rate_limit: 0, overloaded: 0, server_error: 0, other: 0 },
    });
    for (const name of ['tokens', 'box', 'claude_version']) expect(event).not.toHaveProperty(name);
  });

  it('tell of checks that ran out of time, and of their box', () => {
    const box = { installMs: 5, installed: false };
    const run = { at: AT, checks: 'timed-out', durationMs: 7, box } as const;
    expect(checksEvent('Acme/Shop', JOB, run)).toMatchObject({
      type: 'checks.finished',
      outcome: 'timed_out',
      box: { install_ms: 5, installed: false },
    });
  });

  it('tell of a trouble by its word', () => {
    expect(troubleEvent('Acme/Shop', JOB, 'code-host', AT)).toMatchObject({
      type: 'trouble.recorded',
      stage: 'intake',
      trouble: 'code-host',
      job: { repository: 'acme/shop', issue: 5 },
    });
  });
});
