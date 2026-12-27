import type { AgentName, ReviewLens } from 'factory-pack';

import type { Job } from '#spine/job.ts';
import type { StageResult } from '#spine/runner.ts';
import type { FactoryEvent } from '#spine/transitions.ts';

export interface AgentRun {
  readonly at: Date;
  readonly agent: AgentName;
  readonly model: string;
  readonly result: StageResult;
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
  reviewed(job: Job, lens: ReviewLens, verdict: ReviewWord, at: Date): Promise<void>;
}

const nothing = (): Promise<void> => Promise.resolve();

/** Used when nobody listens: no hub is configured. */
export const NO_OBSERVER: JobObserver = {
  created: nothing,
  moved: nothing,
  agentRan: nothing,
  reviewed: nothing,
};
