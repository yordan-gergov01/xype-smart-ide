import { describe, expect, it, vi } from 'vitest';

import { JOBS } from 'xype-config';

import { RunGuard } from '#spine/run-guard.ts';

const live = (): AbortSignal => new AbortController().signal;
const times = (guard: RunGuard, tool: string, call: string, count = JOBS.sameCalls): void => {
  for (let i = 0; i < count; i += 1) guard.onTool({ tool, call });
};

describe('the watch over an agent', () => {
  it('stops the same call again and again, and not one time earlier', () => {
    const guard = new RunGuard(live(), 60_000);
    times(guard, 'Read', 'a', JOBS.sameCalls - 1);
    expect(guard.signal.aborted).toBe(false);
    guard.onTool({ tool: 'Grep', call: 'b' });
    guard.onTool({ tool: 'Read', call: 'a' });
    expect([guard.signal.aborted, guard.halt]).toEqual([true, 'no-progress']);
    guard.close();
  });

  it('takes a new edit for progress, and the same edit for none', () => {
    const guard = new RunGuard(live(), 60_000);
    for (let i = 0; i < 20; i += 1) {
      times(guard, 'mcp__box__run', 'test', JOBS.sameCalls - 1);
      guard.onTool({ tool: 'Edit', call: `edit ${String(i)}` });
    }
    expect(guard.halt).toBeUndefined();
    times(guard, 'Edit', 'edit 0', JOBS.sameCalls - 1);
    expect(guard.halt).toBe('no-progress');
    guard.close();
  });

  it('stops when the time of the job is over, and passes on the person’s stop', async () => {
    const late = new RunGuard(live(), 10);
    await vi.waitFor(() => {
      expect(late.halt).toBe('time');
    });
    const person = new AbortController();
    const guard = new RunGuard(person.signal, Infinity);
    person.abort();
    expect([guard.signal.aborted, guard.halt]).toEqual([true, undefined]);
    guard.close();
  });
});
