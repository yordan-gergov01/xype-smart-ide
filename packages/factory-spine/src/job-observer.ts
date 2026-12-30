import type { AgentName, ReviewLens } from 'factory-pack';

import type { Job } from '#spine/job.ts';
import type { LensTally } from '#spine/review-docs.ts';
import type { BoxFacts, Tokens, ToolCounts, Trouble } from '#spine/run-facts.ts';
import type { Halt } from '#spine/run-guard.ts';
import type { Busy, StageResult } from '#spine/runner.ts';
import type { FactoryEvent } from '#spine/transitions.ts';

export interface AgentRun {
  readonly at: Date;
  readonly agent: AgentName;
  readonly model: string;
  readonly result: StageResult | EndedRun;
  readonly facts: RunFacts;
}

/** A run that ended without a result: what the spine counted stands for what it used. */
export interface EndedRun {
  /** Why it ended: the spine's own watch stopped it, or it broke off. */
  readonly subtype: Halt | 'broke-off';
  readonly isError: true;
  readonly numTurns: number;
  readonly durationMs: number;
  readonly estimatedCostUsd: number;
}

/** What an agent run tells beyond its result. */
export interface RunFacts {
  readonly tools: ToolCounts;
  readonly busy: Readonly<Partial<Record<Busy, number>>>;
  readonly instructions: string;
  readonly claude?: string;
  readonly tokens?: Tokens;
  readonly box?: BoxFacts;
}

/** One run of the project's checks. */
export interface ChecksRun {
  readonly at: Date;
  readonly checks: 'passed' | 'failed' | 'timed-out' | 'stopped';
  readonly durationMs: number;
  readonly box?: BoxFacts;
}

/** Whether the form of an agent's document was right. */
export interface Answer {
  readonly agent: AgentName;
  readonly accepted: boolean;
}

export type ReviewWord = 'PASS' | 'CHANGES';

/**
 * Told what happened to a job after it is on disk (ADR-0053). It has no say: an
 * implementation never throws, never waits for a network and never changes the job.
 */
export interface JobObserver {
  created(job: Job): Promise<void>;
  moved(before: Job, event: FactoryEvent, after: Job): Promise<void>;
  agentRan(job: Job, run: AgentRun): Promise<void>;
  checksRan(job: Job, run: ChecksRun): Promise<void>;
  troubled(job: Job, trouble: Trouble, at: Date): Promise<void>;
  reviewed(job: Job, lens: ReviewLens, verdict: ReviewWord, at: Date): Promise<void>;
  /** After the refuter: `reviewed` says what the reviewer said, this what is left of it. */
  settled(job: Job, tally: LensTally, at: Date): Promise<void>;
  answered(job: Job, answer: Answer, at: Date): Promise<void>;
}

const nothing = (): Promise<void> => Promise.resolve();

/** Used when nobody listens: no hub is configured. */
export const NO_OBSERVER: JobObserver = {
  created: nothing,
  moved: nothing,
  agentRan: nothing,
  checksRan: nothing,
  troubled: nothing,
  reviewed: nothing,
  settled: nothing,
  answered: nothing,
};
