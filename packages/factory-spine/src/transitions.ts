import { JOBS } from 'xype-config';

import { TransitionRefusedError } from '#spine/errors.ts';
import { bandRank, higherBand } from '#spine/risk.ts';
import { type Actor, type Job, type RiskBand, type Stage, type Status } from '#spine/job.ts';

export type FactoryEvent =
  | { readonly type: 'intake.accepted' }
  | { readonly type: 'intake.needs-info' }
  | { readonly type: 'intake.rejected' }
  | { readonly type: 'spec.written' }
  | { readonly type: 'spec.approved' }
  | { readonly type: 'spec.changes-requested' }
  | { readonly type: 'tests.written' }
  | { readonly type: 'build.done' }
  | { readonly type: 'build.disputed' }
  | { readonly type: 'gate.passed'; readonly band: RiskBand }
  | { readonly type: 'gate.failed' }
  | { readonly type: 'review.passed' }
  | { readonly type: 'review.changes' }
  | { readonly type: 'review.tests-weak' }
  | { readonly type: 'risk.assessed'; readonly band: RiskBand }
  | { readonly type: 'pr.opened' }
  | { readonly type: 'merge.done' }
  | { readonly type: 'verify.passed' }
  | { readonly type: 'verify.failed' }
  | { readonly type: 'verify.skipped' }
  | { readonly type: 'verify.waived' }
  | { readonly type: 'stage.failed' }
  | { readonly type: 'limit.reached' }
  | { readonly type: 'limit.raised' }
  | { readonly type: 'checks.again' }
  | { readonly type: 'resume' }
  | { readonly type: 'cancel' };

export type EventType = FactoryEvent['type'];

interface Target {
  readonly stage: Stage;
  readonly status: Status;
  readonly reviewRound?: number;
  readonly ruleBand?: RiskBand;
  readonly riskBand?: RiskBand;
}

interface Rule {
  readonly actor: Actor;
  /** Undefined when the event may be sent; otherwise why it is refused. */
  readonly refuse: (job: Job, event: FactoryEvent) => string | undefined;
  readonly to: (job: Job, event: FactoryEvent) => Target;
}

const OPEN: readonly Status[] = ['active', 'waiting-human', 'needs-human'];

function at(stage: Stage, status: Status): (job: Job) => string | undefined {
  return (job) =>
    job.stage === stage && job.status === status ? undefined : `needs ${stage} / ${status}`;
}

function step(from: Stage, to: Stage, actor: Actor = 'spine', status: Status = 'active'): Rule {
  return { actor, refuse: at(from, 'active'), to: () => ({ stage: to, status }) };
}

function bandOf(event: FactoryEvent): RiskBand {
  if (event.type !== 'risk.assessed' && event.type !== 'gate.passed') {
    throw new TypeError(`no band on ${event.type}`);
  }
  return event.band;
}

/** The risk stage may raise the band set by the rules (and any earlier one), never lower it. */
function risesOrKeeps(job: Job, band: RiskBand): boolean {
  return bandRank(band) >= Math.max(bandRank(job.ruleBand), bandRank(job.riskBand));
}

const AFTER_APPROVAL: readonly Stage[] = ['tests', 'build', 'gate', 'review', 'risk', 'pr'];

/** The spec or the pull request waits for a person, or a later stage needs a person and the spec may be why. */
export function canSendSpecBack(job: Job): boolean {
  if (job.stage === 'spec-approval' || job.stage === 'merge') return job.status === 'waiting-human';
  // The host can refuse the work for good (a rule, a found secret) with the job still active.
  if (job.stage === 'pr' && job.status === 'active') return true;
  return job.status === 'needs-human' && AFTER_APPROVAL.includes(job.stage);
}

/** What the reviews of a round can ask for: another build, or first other tests. */
export const REVIEW_EVENTS: readonly string[] = ['review.changes', 'review.tests-weak'];

/** The builder may refuse the tests of an approved spec once; then a person decides. */
function mayDispute({ history }: Job): boolean {
  const events = history.map((entry) => entry.event);
  return events.lastIndexOf('build.disputed') < events.lastIndexOf('spec.approved');
}

/** Findings that stand send the work back, or after the last round to a person. */
function sentBack(to: Stage): Rule {
  return {
    actor: 'spine',
    refuse: at('review', 'active'),
    to: (job) =>
      job.reviewRound < JOBS.maxReviewRounds
        ? { stage: to, status: 'active' }
        : { stage: 'review', status: 'needs-human' },
  };
}

/**
 * Where a person's `resume` goes on. Findings that stood after the last round need new work:
 * reviewing the same commit again could only pass by luck.
 */
function resumeAt({ stage, history }: Job): Stage {
  const last = history.at(-1)?.event;
  if (last === 'review.changes') return 'build';
  return last === 'review.tests-weak' ? 'tests' : stage;
}

const lastEvent = ({ history }: Job): string | undefined => history.at(-1)?.event;

/** The job used up its limits, and only a person can allow more. */
export const atLimit = (job: Job): boolean =>
  job.status === 'needs-human' && lastEvent(job) === 'limit.reached';

/** The checks failed and no other build came of it yet: they can be run again as they were. */
export const canCheckAgain = (job: Job): boolean =>
  job.stage === 'build' && job.status === 'active' && lastEvent(job) === 'gate.failed';

/** Merged work a person may close without a full check. */
export function canWaive(job: Job): boolean {
  return job.stage === 'verify' && (job.status === 'active' || job.status === 'needs-human');
}

const RULES: Readonly<Record<EventType, Rule>> = {
  'intake.accepted': step('intake', 'spec'),
  'intake.needs-info': step('intake', 'intake', 'spine', 'needs-human'),
  'intake.rejected': step('intake', 'intake', 'spine', 'rejected'),
  'spec.written': step('spec', 'spec-approval', 'spine', 'waiting-human'),
  'spec.approved': {
    actor: 'human',
    refuse: at('spec-approval', 'waiting-human'),
    to: () => ({ stage: 'tests', status: 'active' }),
  },
  'spec.changes-requested': {
    actor: 'human',
    refuse: (job) =>
      canSendSpecBack(job)
        ? undefined
        : 'needs a spec or a pull request that waits, or a stuck stage',
    // A new spec starts its reviews over; the rule band stays, as it never drops.
    to: () => ({ stage: 'spec', status: 'active', reviewRound: 0 }),
  },
  'tests.written': step('tests', 'build'),
  'build.done': step('build', 'gate'),
  'build.disputed': {
    actor: 'spine',
    refuse: at('build', 'active'),
    to: (job) =>
      mayDispute(job)
        ? { stage: 'tests', status: 'active' }
        : { stage: 'build', status: 'needs-human' },
  },
  'gate.passed': {
    actor: 'spine',
    refuse: at('gate', 'active'),
    to: (job, event) => ({
      stage: 'review',
      status: 'active',
      // A round a person granted after the last one stays the last one.
      reviewRound: Math.min(job.reviewRound + 1, JOBS.maxReviewRounds),
      // A later build may touch more risky paths; the rule band only ever rises.
      ruleBand: higherBand(job.ruleBand, bandOf(event)),
      // Only a job sent back from its pull request has a final band here; it rises along.
      ...(job.riskBand !== null && { riskBand: higherBand(job.riskBand, bandOf(event)) }),
    }),
  },
  'gate.failed': step('gate', 'build'),
  'review.passed': step('review', 'risk'),
  'review.changes': sentBack('build'),
  // A missing or weak test is the test writer's to mend, never the builder's.
  'review.tests-weak': sentBack('tests'),
  'risk.assessed': {
    actor: 'spine',
    refuse: (job, event) =>
      at('risk', 'active')(job) ??
      (risesOrKeeps(job, bandOf(event))
        ? undefined
        : 'the risk band may not fall below the rule band or an earlier band'),
    to: (_job, event) => ({ stage: 'pr', status: 'active', riskBand: bandOf(event) }),
  },
  'pr.opened': step('pr', 'merge', 'spine', 'waiting-human'),
  'merge.done': {
    actor: 'human',
    refuse: at('merge', 'waiting-human'),
    to: () => ({ stage: 'verify', status: 'active' }),
  },
  // The job's last event says how merged work ended: checked, skipped or closed by a person.
  'verify.passed': step('verify', 'verify', 'spine', 'done'),
  'verify.failed': step('verify', 'verify', 'spine', 'needs-human'),
  'verify.skipped': step('verify', 'verify', 'spine', 'done'),
  'verify.waived': {
    actor: 'human',
    refuse: (job) => (canWaive(job) ? undefined : 'needs merged work that is not verified'),
    to: () => ({ stage: 'verify', status: 'done' }),
  },
  'stage.failed': {
    actor: 'spine',
    refuse: (job) => (job.status === 'active' ? undefined : 'the job is not active'),
    to: (job) => ({ stage: job.stage, status: 'needs-human' }),
  },
  // The limits hold for all runs of the job together, so it stays there until a person decides.
  'limit.reached': {
    actor: 'spine',
    refuse: (job) => (job.status === 'active' ? undefined : 'the job is not active'),
    to: (job) => ({ stage: job.stage, status: 'needs-human' }),
  },
  'limit.raised': {
    actor: 'human',
    refuse: (job) => (atLimit(job) ? undefined : 'the job has not used up its limits'),
    to: (job) => ({ stage: job.stage, status: 'active' }),
  },
  'checks.again': {
    actor: 'human',
    refuse: (job) => (canCheckAgain(job) ? undefined : 'the last thing was no failed check'),
    to: () => ({ stage: 'gate', status: 'active' }),
  },
  resume: {
    actor: 'human',
    refuse: (job) => {
      if (job.status !== 'needs-human') return 'the job does not need a human';
      return atLimit(job) ? 'the job used up its limits; allow-more raises them' : undefined;
    },
    to: (job) => ({ stage: resumeAt(job), status: 'active' }),
  },
  cancel: {
    actor: 'human',
    refuse: (job) => {
      if (!OPEN.includes(job.status)) return 'the job is finished';
      // "Rejected" would be wrong for work that is already merged.
      return job.stage === 'verify' ? 'the work is merged; finish-unverified ends it' : undefined;
    },
    to: (job) => ({ stage: job.stage, status: 'rejected' }),
  },
};

export const EVENT_TYPES = Object.keys(RULES) as readonly EventType[];

/** Who may send an event: the spine's own code, or a person. */
export function actorOf(type: EventType): Actor {
  return RULES[type].actor;
}

/**
 * The job after `event` sent `by` the spine or a person, or `TransitionRefusedError` when
 * the event is not allowed in the job's current stage and status, or not from that sender.
 * Never changes `job`.
 */
export function applyEvent(job: Job, event: FactoryEvent, by: Actor, now: Date): Job {
  const rule = RULES[event.type];
  const reason =
    rule.actor === by
      ? rule.refuse(job, event)
      : `only ${rule.actor === 'human' ? 'a person' : 'the spine'} may send it`;
  if (reason !== undefined) {
    throw new TransitionRefusedError(job, event.type, reason);
  }
  const target = rule.to(job, event);
  const when = now.toISOString();
  return {
    ...job,
    stage: target.stage,
    status: target.status,
    reviewRound: target.reviewRound ?? job.reviewRound,
    ruleBand: target.ruleBand ?? job.ruleBand,
    riskBand: target.riskBand ?? job.riskBand,
    updatedAt: when,
    history: [
      ...job.history,
      {
        at: when,
        event: event.type,
        actor: rule.actor,
        from: job.stage,
        to: target.stage,
        status: target.status,
      },
    ],
  };
}
