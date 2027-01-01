import { randomUUID } from 'node:crypto';

import type { AgentName, ReviewLens } from 'factory-pack';

import type { AgentRun, Answer, ChecksRun, ReviewWord } from '#spine/job-observer.ts';
import type { Actor, IssueRef, Job, RiskBand, Stage, Status } from '#spine/job.ts';
import type { LensTally } from '#spine/review-docs.ts';
import { TOOL_WORDS, type BoxFacts, type ToolWord, type Trouble } from '#spine/run-facts.ts';
import { BUSY, type Busy } from '#spine/runner.ts';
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
/** How the spine names a run that ended without a result, and the hub's word for it. */
const ENDINGS = {
  'no-progress': 'no_progress',
  time: 'time_limit',
  'broke-off': 'broke_off',
} as const;
type Ending = keyof typeof ENDINGS;
type Outcome = (typeof OUTCOMES)[number] | (typeof ENDINGS)[Ending] | 'other';

const MODEL = /^(?:claude-[a-z0-9.-]{1,56}|fable|opus|sonnet|haiku)$/;
/** The hub's limits; a value beyond them would only get the event refused. */
const MAX_COUNT = 100_000;
const MAX_DURATION_MS = 366 * 86_400_000;
const MAX_COST_USD = 10_000;
const MAX_TOKENS = 1_000_000_000_000;
const MAX_MB = 100_000_000;

interface HubBox {
  readonly install_ms: number;
  readonly installed: boolean;
  /** All three or none: the kernel does not tell them on every machine. */
  readonly peak_mb?: number;
  readonly cpu_ms?: number;
  readonly out_of_memory?: boolean;
}

interface Common {
  /** The same on every retry, so the hub stores the event once. */
  readonly event_id: string;
  readonly job: {
    readonly repository: string;
    /** A number on GitHub, a key like `ABC-12` in Jira. */
    readonly issue: IssueRef;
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
        readonly tools: Readonly<Record<ToolWord, number>>;
        readonly busy: Readonly<Record<Busy, number>>;
        readonly instructions: string;
        readonly claude_version?: string;
        readonly tokens?: {
          readonly input: number;
          readonly output: number;
          readonly cache_read: number;
          readonly cache_write: number;
        };
        readonly box?: HubBox;
      }
    | {
        readonly type: 'checks.finished';
        readonly stage: Stage;
        readonly outcome: 'passed' | 'failed' | 'timed_out' | 'stopped';
        readonly duration_ms: number;
        readonly box?: HubBox;
      }
    | { readonly type: 'trouble.recorded'; readonly stage: Stage; readonly trouble: Trouble }
    | {
        readonly type: 'verdict.recorded';
        readonly lens: ReviewLens;
        readonly review_round: number;
        readonly verdict: 'pass' | 'changes';
      }
    | {
        readonly type: 'findings.settled';
        readonly lens: ReviewLens;
        readonly review_round: number;
        readonly blockers: number;
        readonly majors: number;
        readonly minors: number;
        readonly refuted: number;
      }
    | {
        readonly type: 'answer.checked';
        readonly stage: Stage;
        readonly agent: AgentName;
        readonly accepted: boolean;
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

const whole = (value: number, max: number): number => within(Math.round(value), max);

/** Every word of a vocabulary with its count: what did not happen is a 0, not a gap. */
const counts = <Word extends string>(
  words: readonly Word[],
  of: Readonly<Partial<Record<Word, number>>>,
): Readonly<Record<Word, number>> =>
  Object.fromEntries(words.map((word) => [word, whole(of[word] ?? 0, MAX_COUNT)])) as Record<
    Word,
    number
  >;

function hubBox({ installMs, installed, peakMb, cpuMs, outOfMemory }: BoxFacts): HubBox {
  const known = peakMb !== undefined && cpuMs !== undefined && outOfMemory !== undefined;
  return {
    install_ms: whole(installMs, MAX_DURATION_MS),
    installed,
    ...(known && {
      peak_mb: whole(peakMb, MAX_MB),
      cpu_ms: whole(cpuMs, MAX_DURATION_MS),
      out_of_memory: outOfMemory,
    }),
  };
}

const outcomeOf = (subtype: string): Outcome =>
  Object.hasOwn(ENDINGS, subtype)
    ? ENDINGS[subtype as Ending]
    : (OUTCOMES.find((word) => word === subtype) ?? 'other');

/** One agent run without its session id, which only means something on this machine. */
export function agentEvent(repository: string, job: Job, run: AgentRun): HubEvent {
  const { result, facts } = run;
  const { tokens, box, claude } = facts;
  return {
    ...common(repository, job, run.at.toISOString()),
    type: 'agent.finished',
    stage: job.stage,
    agent: run.agent,
    model: hubModel(run.model),
    outcome: outcomeOf(result.subtype),
    is_error: result.isError,
    turns: whole(result.numTurns, MAX_COUNT),
    duration_ms: whole(result.durationMs, MAX_DURATION_MS),
    estimated_cost_usd: within(result.estimatedCostUsd, MAX_COST_USD),
    tools: counts(TOOL_WORDS, facts.tools),
    busy: counts(BUSY, facts.busy),
    instructions: facts.instructions,
    ...(claude !== undefined && { claude_version: claude }),
    ...(tokens !== undefined && {
      tokens: {
        input: whole(tokens.input, MAX_TOKENS),
        output: whole(tokens.output, MAX_TOKENS),
        cache_read: whole(tokens.cacheRead, MAX_TOKENS),
        cache_write: whole(tokens.cacheWrite, MAX_TOKENS),
      },
    }),
    ...(box !== undefined && { box: hubBox(box) }),
  };
}

export function checksEvent(repository: string, job: Job, run: ChecksRun): HubEvent {
  return {
    ...common(repository, job, run.at.toISOString()),
    type: 'checks.finished',
    stage: job.stage,
    outcome: run.checks === 'timed-out' ? 'timed_out' : run.checks,
    duration_ms: whole(run.durationMs, MAX_DURATION_MS),
    ...(run.box !== undefined && { box: hubBox(run.box) }),
  };
}

export function troubleEvent(repository: string, job: Job, trouble: Trouble, at: Date): HubEvent {
  const about = common(repository, job, at.toISOString());
  return { ...about, type: 'trouble.recorded', stage: job.stage, trouble };
}

export function findingsEvent(
  repository: string,
  job: Job,
  { lens, blockers, majors, minors, refuted }: LensTally,
  at: Date,
): HubEvent {
  return {
    ...common(repository, job, at.toISOString()),
    type: 'findings.settled',
    lens,
    review_round: job.reviewRound,
    blockers,
    majors,
    minors,
    refuted,
  };
}

export function answerEvent(
  repository: string,
  job: Job,
  { agent, accepted }: Answer,
  at: Date,
): HubEvent {
  const about = common(repository, job, at.toISOString());
  return { ...about, type: 'answer.checked', stage: job.stage, agent, accepted };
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
