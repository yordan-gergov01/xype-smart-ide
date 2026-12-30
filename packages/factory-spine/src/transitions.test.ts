import { describe, expect, it } from 'vitest';

import { TransitionRefusedError } from '#spine/errors.ts';
import { newJob, type Job } from '#spine/job.ts';
import { applyEvent, canSendSpecBack, type FactoryEvent } from '#spine/transitions.ts';
import { T0, apply } from '#spine/testing/apply.ts';

function walk(events: readonly FactoryEvent[], start: Job = newJob(7, T0)): Job {
  return events.reduce((job, event) => apply(job, event), start);
}

const TO_REVIEW: readonly FactoryEvent[] = [
  { type: 'intake.accepted' },
  { type: 'spec.written' },
  { type: 'spec.approved' },
  { type: 'tests.written' },
  { type: 'build.done' },
  { type: 'gate.passed', band: 'low' },
];

describe('the happy path', () => {
  it('walks a job from intake to a verified merge', () => {
    const job = walk([
      ...TO_REVIEW,
      { type: 'review.passed' },
      { type: 'risk.assessed', band: 'low' },
      { type: 'pr.opened' },
      { type: 'merge.done' },
      { type: 'verify.passed' },
    ]);
    expect(job).toMatchObject({ stage: 'verify', status: 'done', reviewRound: 1, riskBand: 'low' });
    expect(job.history.map((h) => h.event)).toEqual([
      'intake.accepted',
      'spec.written',
      'spec.approved',
      'tests.written',
      'build.done',
      'gate.passed',
      'review.passed',
      'risk.assessed',
      'pr.opened',
      'merge.done',
      'verify.passed',
    ]);
  });

  it('waits for a human after the spec and after the PR', () => {
    expect(walk(TO_REVIEW.slice(0, 2))).toMatchObject({
      stage: 'spec-approval',
      status: 'waiting-human',
    });
    expect(
      walk([
        ...TO_REVIEW,
        { type: 'review.passed' },
        { type: 'risk.assessed', band: 'low' },
        { type: 'pr.opened' },
      ]),
    ).toMatchObject({ stage: 'merge', status: 'waiting-human' });
  });

  it('records who sent each event and when', () => {
    const job = walk(TO_REVIEW.slice(0, 3));
    expect(job.history.map((h) => h.actor)).toEqual(['spine', 'spine', 'human']);
    expect(job.history[2]).toMatchObject({
      at: T0.toISOString(),
      from: 'spec-approval',
      to: 'tests',
      status: 'active',
    });
  });

  it('does not change the job it was given', () => {
    const start = newJob(7, T0);
    apply(start, { type: 'intake.accepted' });
    expect(start.stage).toBe('intake');
  });
});

describe('loops back', () => {
  it('sends a failed gate back to build', () => {
    expect(walk([...TO_REVIEW.slice(0, 5), { type: 'gate.failed' }]).stage).toBe('build');
  });

  it('sends requested spec changes back to spec', () => {
    const job = walk([...TO_REVIEW.slice(0, 2), { type: 'spec.changes-requested' }]);
    expect(job).toMatchObject({ stage: 'spec', status: 'active' });
  });

  it('sends a spec back from a stuck build, never from a running one', () => {
    const stuck = walk([...TO_REVIEW, { type: 'stage.failed' }]);
    const back = apply(stuck, { type: 'spec.changes-requested' });
    expect(back).toMatchObject({
      stage: 'spec',
      status: 'active',
      reviewRound: 0,
      ruleBand: 'low',
    });
    expect(() => walk([...TO_REVIEW, { type: 'spec.changes-requested' }])).toThrow(
      TransitionRefusedError,
    );
    const intake = walk([{ type: 'stage.failed' }]);
    expect(() => apply(intake, { type: 'spec.changes-requested' })).toThrow(TransitionRefusedError);
  });

  it.each([
    ['tests', TO_REVIEW.slice(0, 3)],
    ['build', TO_REVIEW.slice(0, 4)],
    ['gate', TO_REVIEW.slice(0, 5)],
    ['review', TO_REVIEW],
    ['risk', [...TO_REVIEW, { type: 'review.passed' }]],
    ['pr', [...TO_REVIEW, { type: 'review.passed' }, { type: 'risk.assessed', band: 'low' }]],
  ] as const)('sends the spec back when %s is stuck', (stage, events) => {
    const stuck = walk([...events, { type: 'stage.failed' }]);
    expect(stuck).toMatchObject({ stage, status: 'needs-human' });
    expect(canSendSpecBack(stuck)).toBe(true);
    expect(apply(stuck, { type: 'spec.changes-requested' }).stage).toBe('spec');
  });

  it('never sends a spec back from a job that is finished', () => {
    const waits = walk(TO_REVIEW.slice(0, 2));
    expect(canSendSpecBack(waits)).toBe(true);
    expect(canSendSpecBack(apply(waits, { type: 'cancel' }))).toBe(false);
  });

  it('allows a second review round, then needs a human', () => {
    const round2 = walk([
      ...TO_REVIEW,
      { type: 'review.changes' },
      { type: 'build.done' },
      { type: 'gate.passed', band: 'low' },
    ]);
    expect(round2).toMatchObject({ stage: 'review', reviewRound: 2 });
    const stuck = apply(round2, { type: 'review.changes' });
    expect(stuck).toMatchObject({ stage: 'review', status: 'needs-human', reviewRound: 2 });
  });
});

describe('a job sent back from its pull request', () => {
  const opened = walk([
    ...TO_REVIEW,
    { type: 'review.passed' },
    { type: 'risk.assessed', band: 'low' },
    { type: 'pr.opened' },
  ]);

  it('starts its reviews over and raises the final band with the rule band', () => {
    const back = walk([{ type: 'spec.changes-requested' }], opened);
    expect(back).toMatchObject({ stage: 'spec', status: 'active', reviewRound: 0 });
    const again = walk(
      [
        { type: 'spec.written' },
        { type: 'spec.approved' },
        { type: 'tests.written' },
        { type: 'build.done' },
        { type: 'gate.passed', band: 'high' },
      ],
      back,
    );
    expect(again).toMatchObject({ stage: 'review', ruleBand: 'high', riskBand: 'high' });
  });

  it('can also go back while the host refuses the work, but not once it is merged', () => {
    const atPr = walk([
      ...TO_REVIEW,
      { type: 'review.passed' },
      { type: 'risk.assessed', band: 'low' },
    ]);
    expect(walk([{ type: 'spec.changes-requested' }], atPr).stage).toBe('spec');
    const merged = walk([{ type: 'merge.done' }], opened);
    expect(() => apply(merged, { type: 'spec.changes-requested' })).toThrow(TransitionRefusedError);
  });
});

describe('merged work', () => {
  const merged = walk([
    ...TO_REVIEW,
    { type: 'review.passed' },
    { type: 'risk.assessed', band: 'low' },
    { type: 'pr.opened' },
    { type: 'merge.done' },
  ]);

  it('is done only once it is verified, skipped or closed by a person', () => {
    expect(merged).toMatchObject({ stage: 'verify', status: 'active' });
    expect(walk([{ type: 'verify.skipped' }], merged).status).toBe('done');
    expect(walk([{ type: 'verify.waived' }], merged).status).toBe('done');
    const failed = walk([{ type: 'verify.failed' }], merged);
    expect(failed).toMatchObject({ stage: 'verify', status: 'needs-human' });
    expect(walk([{ type: 'verify.waived' }], failed).status).toBe('done');
    expect(walk([{ type: 'resume' }, { type: 'verify.passed' }], failed).status).toBe('done');
  });

  it('is closed without proof only by a person, and never before the merge', () => {
    expect(() => applyEvent(merged, { type: 'verify.waived' }, 'spine', T0)).toThrow(
      /only a person/,
    );
    expect(() => apply(walk(TO_REVIEW), { type: 'verify.waived' })).toThrow(TransitionRefusedError);
    const done = walk([{ type: 'verify.passed' }], merged);
    expect(() => apply(done, { type: 'verify.waived' })).toThrow(TransitionRefusedError);
  });

  it('cannot be rejected any more', () => {
    expect(() => apply(merged, { type: 'cancel' })).toThrow(/finish-unverified/);
  });
});

describe('the tests of a spec', () => {
  const building = walk(TO_REVIEW.slice(0, 4));

  it('go back to their writer once when the builder refuses them, then to a person', () => {
    const again = apply(building, { type: 'build.disputed' });
    expect(again).toMatchObject({ stage: 'tests', status: 'active' });
    const twice = walk([{ type: 'tests.written' }, { type: 'build.disputed' }], again);
    expect(twice).toMatchObject({ stage: 'build', status: 'needs-human' });
    expect(apply(twice, { type: 'resume' })).toMatchObject({ stage: 'build', status: 'active' });
    const fresh = walk([{ type: 'spec.changes-requested' }, ...TO_REVIEW.slice(1, 4)], twice);
    expect(apply(fresh, { type: 'build.disputed' }).stage).toBe('tests');
  });

  it('go back to their writer when a review finds them wanting, also after the last round', () => {
    const weak = walk([...TO_REVIEW, { type: 'review.tests-weak' }]);
    expect(weak).toMatchObject({ stage: 'tests', status: 'active', reviewRound: 1 });
    const last = walk([...TO_REVIEW.slice(3), { type: 'review.tests-weak' }], weak);
    expect(last).toMatchObject({ stage: 'review', status: 'needs-human', reviewRound: 2 });
    expect(apply(last, { type: 'resume' })).toMatchObject({ stage: 'tests', status: 'active' });
  });
});

describe('side exits', () => {
  it('needs a human when intake lacks information', () => {
    expect(walk([{ type: 'intake.needs-info' }])).toMatchObject({
      stage: 'intake',
      status: 'needs-human',
    });
  });

  it('rejects at intake', () => {
    expect(walk([{ type: 'intake.rejected' }]).status).toBe('rejected');
  });

  it('stops at a limit, which a resume does not raise, and goes on in the same place', () => {
    const atGate = walk([...TO_REVIEW.slice(0, 5), { type: 'limit.reached' }]);
    expect(atGate).toMatchObject({ stage: 'gate', status: 'needs-human' });
    expect(() => apply(atGate, { type: 'resume' })).toThrow('allow-more');
    expect(apply(atGate, { type: 'limit.raised' })).toMatchObject({
      stage: 'gate',
      status: 'active',
    });
    const failed = walk([...TO_REVIEW.slice(0, 5), { type: 'stage.failed' }]);
    expect(() => apply(failed, { type: 'limit.raised' })).toThrow('has not used up');
  });

  it('takes failed checks again only before the next build', () => {
    const failed = walk([...TO_REVIEW.slice(0, 5), { type: 'gate.failed' }]);
    expect(apply(failed, { type: 'checks.again' })).toMatchObject({
      stage: 'gate',
      status: 'active',
    });
    const fresh = walk(TO_REVIEW.slice(0, 4));
    expect(() => apply(fresh, { type: 'checks.again' })).toThrow('no failed check');
  });

  it('needs a human when a stage fails, and resumes there', () => {
    const failed = walk([...TO_REVIEW.slice(0, 4), { type: 'stage.failed' }]);
    expect(failed).toMatchObject({ stage: 'build', status: 'needs-human' });
    expect(apply(failed, { type: 'resume' })).toMatchObject({
      stage: 'build',
      status: 'active',
    });
  });

  it('lets a human cancel any open job', () => {
    expect(walk([...TO_REVIEW.slice(0, 2), { type: 'cancel' }])).toMatchObject({
      stage: 'spec-approval',
      status: 'rejected',
    });
  });
});

describe('refusals', () => {
  const refused: readonly [string, readonly FactoryEvent[], FactoryEvent][] = [
    ['a review without a passed gate', TO_REVIEW.slice(0, 5), { type: 'review.passed' }],
    ['a merge before the PR', [...TO_REVIEW, { type: 'review.passed' }], { type: 'merge.done' }],
    ['a build before its tests', TO_REVIEW.slice(0, 3), { type: 'build.done' }],
    ['a build before spec approval', TO_REVIEW.slice(0, 2), { type: 'build.done' }],
    ['an approval of an unwritten spec', TO_REVIEW.slice(0, 1), { type: 'spec.approved' }],
    ['a resume of an active job', [], { type: 'resume' }],
    ['a stage failure while waiting for a human', TO_REVIEW.slice(0, 2), { type: 'stage.failed' }],
    ['skipping intake', [], { type: 'spec.written' }],
  ];

  it.each(refused)('refuses %s', (_name, before, event) => {
    const job = walk(before);
    expect(() => apply(job, event)).toThrow(TransitionRefusedError);
  });

  it('refuses any event on a finished job', () => {
    const rejected = walk([{ type: 'intake.rejected' }]);
    expect(() => apply(rejected, { type: 'cancel' })).toThrow(TransitionRefusedError);
    expect(() => apply(rejected, { type: 'resume' })).toThrow(TransitionRefusedError);
  });

  it('never lowers the risk band', () => {
    const atRisk = walk([...TO_REVIEW, { type: 'review.passed' }]);
    const high: Job = { ...atRisk, riskBand: 'high' };
    expect(() => apply(high, { type: 'risk.assessed', band: 'medium' })).toThrow(/may not fall/);
    expect(apply(high, { type: 'risk.assessed', band: 'high' }).riskBand).toBe('high');
  });

  it('keeps the rule band as a floor the assessor cannot go under (ADR-0044)', () => {
    const toRules = TO_REVIEW.slice(0, -1);
    const atRisk = walk([
      ...toRules,
      { type: 'gate.passed', band: 'medium' },
      { type: 'review.passed' },
    ]);
    expect(atRisk).toMatchObject({ ruleBand: 'medium', riskBand: null });
    expect(() => apply(atRisk, { type: 'risk.assessed', band: 'low' })).toThrow(/rule band/);
    expect(apply(atRisk, { type: 'risk.assessed', band: 'high' }).riskBand).toBe('high');
  });

  it('never lowers the rule band on a later gate pass', () => {
    const job = walk([
      ...TO_REVIEW.slice(0, -1),
      { type: 'gate.passed', band: 'high' },
      { type: 'review.changes' },
      { type: 'build.done' },
      { type: 'gate.passed', band: 'low' },
    ]);
    expect(job).toMatchObject({ stage: 'review', reviewRound: 2, ruleBand: 'high' });
    const raised = walk([
      ...TO_REVIEW,
      { type: 'review.changes' },
      { type: 'build.done' },
      { type: 'gate.passed', band: 'medium' },
    ]);
    expect(raised.ruleBand).toBe('medium');
  });
});

describe('senders', () => {
  it('refuses a human decision sent by the spine, and the reverse', () => {
    const waiting = walk(TO_REVIEW.slice(0, 2));
    expect(() => applyEvent(waiting, { type: 'spec.approved' }, 'spine', T0)).toThrow(
      /only a person may send it/,
    );
    const building = walk(TO_REVIEW.slice(0, 3));
    expect(() => applyEvent(building, { type: 'build.done' }, 'human', T0)).toThrow(
      /only the spine may send it/,
    );
  });

  it('names where the job stands when it refuses', () => {
    const job = walk(TO_REVIEW.slice(0, 2));
    try {
      apply(job, { type: 'merge.done' });
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({
        jobId: 'issue-7',
        stage: 'spec-approval',
        status: 'waiting-human',
        event: 'merge.done',
      });
    }
  });
});

describe('every remaining branch', () => {
  it('keeps the review round when the gate fails', () => {
    const round1 = walk([...TO_REVIEW, { type: 'review.changes' }, { type: 'build.done' }]);
    expect(apply(round1, { type: 'gate.failed' }).reviewRound).toBe(1);
  });

  it('resumes a stuck second round with a build, and reviews it as round 2 again', () => {
    const stuck = walk([
      ...TO_REVIEW,
      { type: 'review.changes' },
      { type: 'build.done' },
      { type: 'gate.passed', band: 'low' },
      { type: 'review.changes' },
    ]);
    const again = apply(stuck, { type: 'resume' });
    expect(again).toMatchObject({ stage: 'build', status: 'active', reviewRound: 2 });
    const built = apply(again, { type: 'build.done' });
    const reviewed = apply(built, { type: 'gate.passed', band: 'low' });
    expect(reviewed).toMatchObject({ stage: 'review', reviewRound: 2 });
    expect(apply(reviewed, { type: 'review.changes' }).status).toBe('needs-human');
  });

  it('resumes intake after missing information', () => {
    expect(walk([{ type: 'intake.needs-info' }, { type: 'resume' }])).toMatchObject({
      stage: 'intake',
      status: 'active',
    });
  });

  it('cancels from active and from needs-human, never after a merge', () => {
    expect(walk([{ type: 'cancel' }]).status).toBe('rejected');
    expect(walk([{ type: 'stage.failed' }, { type: 'cancel' }]).status).toBe('rejected');
    const merged = walk([
      ...TO_REVIEW,
      { type: 'review.passed' },
      { type: 'risk.assessed', band: 'low' },
      { type: 'pr.opened' },
      { type: 'merge.done' },
    ]);
    expect(() => apply(merged, { type: 'cancel' })).toThrow(TransitionRefusedError);
  });

  it('refuses a resume while waiting for a person', () => {
    expect(() => apply(walk(TO_REVIEW.slice(0, 2)), { type: 'resume' })).toThrow(
      TransitionRefusedError,
    );
  });

  it('records a stage failure in place', () => {
    const failed = walk([{ type: 'intake.accepted' }, { type: 'stage.failed' }]);
    expect(failed.history.at(-1)).toMatchObject({
      event: 'stage.failed',
      from: 'spec',
      to: 'spec',
      status: 'needs-human',
    });
  });

  it('stamps each change with the time it happened', () => {
    const later = new Date('2026-12-16T12:00:00Z');
    const job = apply(newJob(7, T0), { type: 'intake.accepted' }, later);
    expect(job).toMatchObject({ createdAt: T0.toISOString(), updatedAt: later.toISOString() });
  });
});
