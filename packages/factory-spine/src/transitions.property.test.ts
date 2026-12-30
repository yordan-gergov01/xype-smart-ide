import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { JOBS } from 'xype-config';

import { TransitionRefusedError } from '#spine/errors.ts';
import { assertValidJob } from '#spine/job-file.ts';
import { newJob, RISK_BANDS, type Job } from '#spine/job.ts';
import { bandRank } from '#spine/risk.ts';
import { T0 } from '#spine/testing/apply.ts';
import {
  actorOf,
  applyEvent,
  atLimit,
  EVENT_TYPES,
  type FactoryEvent,
} from '#spine/transitions.ts';

/** `deep-checks.sh` asks for many more runs than the ordinary tests. */
const numRuns = Number(process.env.XYPE_PROPERTY_RUNS ?? 500);

const event = fc
  .record({ type: fc.constantFrom(...EVENT_TYPES), band: fc.constantFrom(...RISK_BANDS) })
  .map(({ type, band }): FactoryEvent =>
    type === 'gate.passed' || type === 'risk.assessed' ? { type, band } : { type },
  );

/** Where a job can go on: otherwise random events rarely get past the first stages. */
const forward: Readonly<Record<Job['stage'], readonly FactoryEvent['type'][]>> = {
  intake: ['intake.accepted', 'intake.needs-info'],
  spec: ['spec.written'],
  'spec-approval': ['spec.approved', 'spec.changes-requested'],
  tests: ['tests.written'],
  build: ['build.done', 'build.done', 'build.disputed'],
  gate: ['gate.passed', 'gate.failed'],
  review: ['review.passed', 'review.changes', 'review.tests-weak'],
  risk: ['risk.assessed'],
  pr: ['pr.opened'],
  merge: ['merge.done', 'spec.changes-requested'],
  verify: ['verify.passed', 'verify.failed', 'verify.skipped', 'verify.waived'],
};

const move = fc.oneof(
  { weight: 1, arbitrary: event.map((sent) => () => sent) },
  {
    weight: 15,
    arbitrary: fc
      .record({ pick: fc.nat(), band: fc.constantFrom(...RISK_BANDS) })
      .map(({ pick, band }) => (job: Job): FactoryEvent => {
        if (atLimit(job)) return { type: 'limit.raised' };
        if (job.status === 'needs-human') return { type: 'resume' };
        const types = forward[job.stage];
        const type = types[pick % types.length] ?? 'cancel';
        return type === 'gate.passed' || type === 'risk.assessed' ? { type, band } : { type };
      }),
  },
);

/** Every job state a sequence of events goes through; a refused event changes nothing. */
function walk(moves: readonly ((job: Job) => FactoryEvent)[]): Job[] {
  const states = [newJob(7, T0)];
  for (const next of moves) {
    const job = states.at(-1) as Job;
    const sent = next(job);
    try {
      states.push(applyEvent(job, sent, actorOf(sent.type), T0));
    } catch (error) {
      if (!(error instanceof TransitionRefusedError)) throw error;
    }
  }
  return states;
}

const walks = fc.array(move, { maxLength: 60, size: 'max' }).map(walk);

function holds(check: (states: readonly Job[]) => void): Promise<void> {
  return fc.assert(fc.property(walks, check), { numRuns });
}

describe('any sequence of events', { timeout: 120_000 }, () => {
  it('leaves a valid job', async () => {
    await holds((states) => {
      assertValidJob(states.at(-1) as Job, 'issue-7');
    });
  });

  it('never lowers the rule band, nor puts the final band below it', async () => {
    await holds((states) => {
      states.reduce((before, job) => {
        expect(bandRank(job.ruleBand)).toBeGreaterThanOrEqual(bandRank(before.ruleBand));
        return job;
      });
      for (const { riskBand, ruleBand, stage } of states) {
        if (stage === 'pr' || stage === 'merge')
          expect(bandRank(riskBand)).toBeGreaterThanOrEqual(bandRank(ruleBand));
      }
    });
  });

  it('keeps to the review rounds and never moves a finished job', async () => {
    await holds((states) => {
      for (const [i, job] of states.entries()) {
        expect(job.reviewRound).toBeLessThanOrEqual(JOBS.maxReviewRounds);
        if (job.status === 'done' || job.status === 'rejected') expect(i).toBe(states.length - 1);
      }
    });
  });

  it('reaches a pull request only through approval, gate, review and risk, in that order', async () => {
    await holds((states) => {
      const events = (states.at(-1) as Job).history.map((entry) => entry.event);
      const opened = events.indexOf('pr.opened');
      if (opened === -1) return;
      const steps = [
        'spec.approved',
        'tests.written',
        'build.done',
        'gate.passed',
        'review.passed',
        'risk.assessed',
      ];
      const at = steps.map((name) => events.lastIndexOf(name, opened));
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(at[0]).toBeGreaterThan(events.lastIndexOf('spec.written', opened));
    });
  });

  it('lets the builder refuse the tests of a spec once, then asks a person', async () => {
    await holds((states) => {
      let refused = 0;
      for (const { event, to, status } of (states.at(-1) as Job).history) {
        if (event === 'spec.approved') refused = 0;
        if (event !== 'build.disputed') continue;
        refused += 1;
        expect([to, status]).toEqual(
          refused === 1 ? ['tests', 'active'] : ['build', 'needs-human'],
        );
      }
    });
  });

  it('does get to a merge and past it', async () => {
    // Without this the properties above could hold because nothing ever happens.
    const reached = (await fc.sample(walks, { numRuns: 500 })).filter((s) =>
      s.some(({ stage }) => stage === 'verify'),
    );
    expect(reached.length).toBeGreaterThan(10);
  });
});
