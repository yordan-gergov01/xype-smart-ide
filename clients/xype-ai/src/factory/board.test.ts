import { describe, expect, it } from 'vitest';

import { actionsOf, offeredActions } from './actions.ts';
import { board, groupOf, stateOf } from './board.ts';
import { parseRequest } from './request.ts';
import { guideOf } from './guide.ts';
import { sampleDetails, sampleJob } from './testing/sample.ts';

const ready = sampleJob({ id: 'issue-1' });
const running = sampleJob({ id: 'issue-2', stage: 'build' }, { running: true });
const spec = sampleJob(
  { id: 'issue-3', stage: 'spec-approval', status: 'waiting-human' },
  { canSendSpecBack: true },
);
const merge = sampleJob(
  { id: 'issue-4', stage: 'merge', status: 'waiting-human' },
  { canSendSpecBack: true },
);
const asked = sampleJob({ id: 'issue-6', status: 'needs-human' }, { needsAnswers: true });
const stuck = sampleJob({ id: 'issue-7', stage: 'gate', status: 'needs-human' });
const held = sampleJob(
  { id: 'issue-8', stage: 'build', status: 'needs-human' },
  { held: 'git/hooks', canSendSpecBack: true },
);
const done = sampleJob({ id: 'issue-9', stage: 'merge', status: 'done' });
const stopped = sampleJob({ id: 'issue-10', status: 'rejected' });

const NOTHING = { hasChanges: false, canStop: false };

describe('board', () => {
  it('groups jobs by who has to act, and leaves empty groups out', () => {
    const jobs = [ready, running, spec, merge, asked, stuck, held, done, stopped];
    const names = board(jobs).map(({ name, jobs }) => [name, jobs.map(({ job }) => job.id)]);
    expect(names).toEqual([
      ['Needs you', ['issue-3', 'issue-4', 'issue-6', 'issue-7', 'issue-8']],
      ['Running', ['issue-2']],
      ['Ready to run', ['issue-1']],
      ['Finished', ['issue-9', 'issue-10']],
    ]);
    expect(board([done]).map(({ name }) => name)).toEqual(['Finished']);
  });

  it('says in words where a job is', () => {
    expect([ready, spec, asked, stuck, held, done, stopped].map(stateOf)).toEqual([
      'intake',
      'spec approval: waits for you',
      'intake: has questions',
      'checks: needs you',
      'build: held',
      'done',
      'stopped at intake',
    ]);
  });
});

describe('actionsOf', () => {
  it('puts the next step first', () => {
    expect(actionsOf(ready)).toEqual(['run', 'cancel']);
    expect(actionsOf(spec)).toEqual(['approve', 'send-back', 'cancel']);
    expect(actionsOf(merge)).toEqual(['merge', 'record-merge', 'send-back', 'cancel']);
    expect(actionsOf(asked)).toEqual(['answer', 'cancel']);
    expect(actionsOf(stuck)).toEqual(['resume', 'cancel']);
  });

  const after = (event: string, stage: 'build' | 'gate', status: 'active' | 'needs-human') =>
    sampleJob({
      stage,
      status,
      history: [{ at: '', event, actor: 'spine', from: 'gate', to: stage, status }],
    });

  it('lets a person allow more at a limit, and check again before the next build', () => {
    const limit = after('limit.reached', 'gate', 'needs-human');
    expect(actionsOf(limit)).toEqual(['allow-more', 'cancel']);
    const usage = {
      used: { turns: 600, costUsd: 4, ms: 60_000 },
      allowed: { turns: 600, costUsd: 60, ms: 480 * 60_000 },
    };
    expect(guideOf(sampleDetails(limit, { usage }))).toContain(
      '600 of 600 turns, $4.00 of $60.00, 1 of 480 minutes',
    );
    const failed = after('gate.failed', 'build', 'active');
    expect(actionsOf(failed)).toEqual(['run', 'check-again', 'cancel']);
    expect(guideOf(sampleDetails(failed))).toContain('Check again without a build');
    expect(guideOf(sampleDetails(after('stage.failed', 'gate', 'needs-human')))).toContain(
      'without a new build',
    );
  });

  it('offers nothing while a job runs or once it ended, and no way on for a held one', () => {
    for (const job of [running, done, stopped]) expect(actionsOf(job)).toEqual([]);
    expect(actionsOf(held)).toEqual(['cancel']);
    // Merged work cannot be cancelled any more.
    const verify = sampleJob({ stage: 'verify' });
    expect(actionsOf(verify)).toEqual(['run', 'finish']);
    const unproven = sampleJob({ stage: 'verify', status: 'needs-human' });
    expect(actionsOf(unproven)).toEqual(['resume', 'finish']);
    expect(actionsOf(sampleJob({ stage: 'verify' }, { held: 'git/hooks' }))).toEqual(['finish']);
  });
});

describe('a run that was cut off', () => {
  const cut = sampleJob({ stage: 'build' }, { cutOff: true });
  // The lock of a finished job still keeps the others from running.
  const done = sampleJob({ stage: 'verify', status: 'done' }, { cutOff: true });

  it('needs the person, who can only recover it', () => {
    expect([groupOf(cut), stateOf(cut)]).toEqual(['Needs you', 'build: cut off']);
    expect(actionsOf(cut)).toEqual(['recover']);
    expect([groupOf(done), stateOf(done)]).toEqual(['Needs you', 'verify: cut off']);
    const waits = sampleJob({ stage: 'merge', status: 'waiting-human' }, { cutOff: true });
    expect(actionsOf(waits)).toEqual(['recover']);
  });
});

describe('offeredActions', () => {
  it('stops only a run of this window', () => {
    const details = sampleDetails(running);
    expect(offeredActions(details, { hasChanges: false, canStop: true })).toEqual(['stop']);
    expect(offeredActions(details, NOTHING)).toEqual([]);
  });

  it('offers the checks before the merge only where there is an address for them', () => {
    const preview = 'Browser checks before the merge: not run.';
    expect(offeredActions(sampleDetails(merge, { preview }), NOTHING)).toContain('check');
    expect(offeredActions(sampleDetails(merge), NOTHING)).not.toContain('check');
    for (const other of [held, running, done, spec]) {
      expect(offeredActions(sampleDetails(other, { preview }), NOTHING)).not.toContain('check');
    }
  });
});

describe('parseRequest', () => {
  it('takes only known actions, with words only where they belong', () => {
    const page = 'abc';
    const run = { page, action: 'run', text: 'x' };
    expect(parseRequest(run)).toEqual({ ...run, text: '' });
    const answer = { page, action: 'answer', text: 'Yes' };
    expect(parseRequest(answer)).toEqual(answer);
    for (const bad of [
      null,
      'run',
      {},
      { action: 'run' },
      { page, action: 'toString' },
      { page, action: 'answer' },
      { page, action: 'answer', text: 'x'.repeat(20_001) },
    ]) {
      expect(parseRequest(bad)).toBeUndefined();
    }
  });
});
