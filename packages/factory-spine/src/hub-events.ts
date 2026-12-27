import { randomUUID } from 'node:crypto';

import type { AgentName, ReviewLens } from 'factory-pack';

import type { AgentRun, ReviewWord } from '#spine/job-observer.ts';
import type { Actor, Job, RiskBand, Stage, Status } from '#spine/job.ts';
import { actorOf, type EventType, type FactoryEvent } from '#spine/transitions.ts';

// The hub's event contract (docs/interfaces.md, ADR-0047). Every field is built here from a
// fixed word, a number or a time; no text of an issue, a spec, a review, an error or a file.

/** The runner's `subtype` words the hub knows; any other one is sent as `other`. */
const OUTCOMES = [
  'success',
  'error_max_turns',
  'error_max_budget_usd',
  'error_during_execution',
] as const;
type Outcome = (typeof OUTCOMES)[number] | 'other';

const MODEL = /^(?:claude-[a-z0-9.-]{1,56}|fable|opus|sonnet|haiku)$/;
/** The hub's limits; a value beyond them would only get the event refused. */
const MAX_COUNT = 100_000;
const MAX_DURATION_MS = 366 * 86_400_000;
const MAX_COST_USD = 10_000;

interface Common {
  /** The same on every retry, so the hub stores the event once. */
  readonly event_id: string;
  readonly job: {
    readonly repository: string;
    readonly issue: number;
    readonly created_at: string;
  };
  readonly at: string;
}

export type HubEvent = Common &
  (
    | { readonly type: 'job.created' }
    | {
        readonly type: 'job.transition';
        readonly seq: number;
        readonly name: EventType;
        readonly actor: Actor;
        readonly left: { readonly stage: Stage; readonly status: Status; readonly since: string };
        readonly entered: { readonly stage: Stage; readonly status: Status };
        readonly review_round: number;
        readonly band?: RiskBand;
        readonly pr?: number;
      }
    | {
        readonly type: 'agent.finished';
        readonly stage: Stage;
        readonly agent: AgentName;
        readonly model: string;
        readonly outcome: Outcome;
        readonly is_error: boolean;
        readonly turns: number;
        readonly duration_ms: number;
        readonly estimated_cost_usd: number;
      }
    | {
        readonly type: 'verdict.recorded';
        readonly lens: ReviewLens;
        readonly review_round: number;
        readonly verdict: 'pass' | 'changes';
      }
  );

/** `repository` is the GitHub `owner/name` of the project's origin, never a path. */
function common(repository: string, job: Job, at: string): Common {
  return {
    event_id: randomUUID(),
    job: {
      repository: repository.toLowerCase(),
      issue: job.issue,
      created_at: job.createdAt,
    },
    at,
  };
}

const within = (value: number, max: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(value, 0), max) : 0;

export function createdEvent(repository: string, job: Job): HubEvent {
  return { ...common(repository, job, job.createdAt), type: 'job.created' };
}

/** `pr` is the number of the pull request that `pr.opened` opened, when it is known. */
export function transitionEvent(
  repository: string,
  { before, event, after }: { before: Job; event: FactoryEvent; after: Job },
  pr?: number,
): HubEvent {
  return {
    ...common(repository, after, after.updatedAt),
    type: 'job.transition',
    seq: after.history.length,
    name: event.type,
    actor: actorOf(event.type),
    left: { stage: before.stage, status: before.status, since: before.updatedAt },
    entered: { stage: after.stage, status: after.status },
    review_round: after.reviewRound,
    ...('band' in event && { band: event.band }),
    ...(event.type === 'pr.opened' && pr !== undefined && { pr }),
  };
}

/** The model without Claude Code's mark for a long context; the hub counts by model. */
function hubModel(name: string): string {
  const model = name.replace(/\[1m\]$/, '');
  return MODEL.test(model) ? model : 'other';
}

/** One agent run without its session id, which only means something on this machine. */
export function agentEvent(repository: string, job: Job, run: AgentRun): HubEvent {
  const { result } = run;
  return {
    ...common(repository, job, run.at.toISOString()),
    type: 'agent.finished',
    stage: job.stage,
    agent: run.agent,
    model: hubModel(run.model),
    outcome: OUTCOMES.find((word) => word === result.subtype) ?? 'other',
    is_error: result.isError,
    turns: within(Math.round(result.numTurns), MAX_COUNT),
    duration_ms: within(Math.round(result.durationMs), MAX_DURATION_MS),
    estimated_cost_usd: within(result.estimatedCostUsd, MAX_COST_USD),
  };
}

export function verdictEvent(
  repository: string,
  job: Job,
  { lens, verdict, at }: { lens: ReviewLens; verdict: ReviewWord; at: Date },
): HubEvent {
  return {
    ...common(repository, job, at.toISOString()),
    type: 'verdict.recorded',
    lens,
    review_round: job.reviewRound,
    verdict: verdict === 'PASS' ? 'pass' : 'changes',
  };
}
