// The reports on how jobs, agents and the system did. docs/interfaces.md defines each number.

import type { Job, Period, RiskBand, Spread, Stage, Status } from './hub.ts';

/** The agents a job can have. */
export const AGENTS = [
  'intake',
  'spec-writer',
  'test-writer',
  'builder',
  'reviewer-code',
  'reviewer-tests',
  'reviewer-security',
  'reviewer-ux',
  'refuter',
  'risk-assessor',
  'verifier',
] as const;

/** Every number about jobs; a job shows it, does not, or it is not known. */
export const MEASURES = [
  'spec_first',
  'checks_first',
  'review_first',
  'rebuilt',
  'stopped',
  'untouched',
  'escaped',
  'run_failed',
  'no_progress',
  'used_up',
  'answer_refused',
  'needs_info',
  'spec_returned',
  'tests_disputed',
  'tests_weak',
  'trouble',
  'install_failed',
  'out_of_memory',
  'job_limit',
  'checks_failed',
  'findings_refuted',
] as const;
export type Measure = (typeof MEASURES)[number];

/** What can go wrong around the agents. */
export const SIGNS = [
  'docker',
  'git',
  'code-host',
  'browser',
  'claude',
  'lock',
  'tracker',
  'install_failed',
  'out_of_memory',
  'job_limit',
  'max_turns',
  'max_budget',
  'time_limit',
  'rate_limit',
  'overloaded',
  'server_error',
  'other_refusal',
] as const;
export type Sign = (typeof SIGNS)[number];

/** `hits` of `of`; when `of` is 0 there was nothing to count. */
export interface Share {
  readonly hits: number;
  readonly of: number;
}

/** Medians over the merged jobs with a recorded agent run. */
export interface MergedWork {
  readonly jobs: number;
  readonly turns: number;
  readonly agentSeconds: number;
  readonly estimatedCostUsd: number;
}

export interface JobResults {
  readonly merged: number;
  /** Refused by intake or cancelled. */
  readonly rejected: number;
  readonly shares: Readonly<Record<Measure, Share>>;
  readonly extraBuilds: number;
  readonly mergedWork: MergedWork | null;
  /** Null when no rejected job has a recorded run. */
  readonly rejectedCostUsd: number | null;
}

export interface Week extends JobResults {
  readonly monday: string;
}

export interface ChecksCount {
  readonly passed: number;
  readonly failed: number;
  readonly timedOut: number;
  readonly stopped: number;
}

/** Sums over the runs that told; null when none did. */
export interface RunUse {
  readonly counted: number;
  readonly tools: Readonly<Record<string, number>> | null;
  readonly busy: Readonly<Record<string, number>> | null;
  readonly tokensTold: number;
  readonly tokens: Readonly<Record<string, number>> | null;
  readonly boxesTold: number;
  readonly peakMb: number | null;
  readonly cpuSeconds: number | null;
}

export interface AgentWork {
  readonly agent: string;
  readonly runs: number;
  readonly failed: number;
  readonly usedUp: number;
  readonly noProgress: Share;
  readonly accepted: Share;
  readonly medianTurns: number;
  readonly medianSeconds: number;
  readonly estimatedCostUsd: number;
  readonly use: RunUse;
}

/** One agent with one model and one text of instructions. */
export interface AgentVersion {
  readonly agent: string;
  readonly model: string;
  readonly instructions: string | null;
  readonly first: string;
  readonly last: string;
  readonly runs: number;
  readonly failed: number;
  readonly medianTurns: number;
  readonly medianSeconds: number;
  readonly medianCostUsd: number;
}

export interface Findings {
  readonly reviews: number;
  readonly blockers: number;
  readonly majors: number;
  readonly minors: number;
  readonly refuted: number;
}

export interface LensWork {
  readonly lens: string;
  readonly changes: Share;
  /** Null when no review's findings were reported. */
  readonly findings: Findings | null;
}

/** Over the jobs that ended in the period. */
export interface Evaluation extends Period {
  readonly jobs: JobResults;
  readonly before: JobResults;
  readonly weeks: readonly Week[];
  readonly checks: ChecksCount;
  readonly agents: readonly AgentWork[];
  readonly versions: readonly AgentVersion[];
  readonly lenses: readonly LensWork[];
  readonly choices: {
    readonly repositories: readonly string[];
    readonly models: readonly string[];
  };
}

export interface SignCount {
  readonly times: number;
  readonly jobs: number;
  /** Null where only the bad ones are recorded. */
  readonly of: number | null;
}

export interface StageLoad {
  readonly stage: Stage;
  readonly jobs: number;
  readonly active: Spread;
  readonly waiting: Spread;
}

export interface Queued {
  readonly stage: Stage;
  readonly status: Status;
  readonly jobs: number;
  /** ISO time; the IDE's channel keeps no `Date`. */
  readonly oldest: string;
}

/** What happened in the period, in every job, and the open jobs as of now. */
export interface SystemReport extends Period {
  readonly stages: readonly StageLoad[];
  readonly queue: readonly Queued[];
  readonly signs: Readonly<Record<Sign, SignCount>>;
  readonly repeated: Readonly<Record<string, number>> | null;
  readonly medianInstallSeconds: number | null;
  readonly repositories: readonly string[];
}

export interface JobsPage {
  readonly jobs: readonly Job[];
  /** `after` of the next page; null on the last one. */
  readonly next: string | null;
}

/** One thing that happened to a job; `at` is an ISO time. */
export type HistoryEntry = { readonly at: string } & (
  | { readonly type: 'job.created' }
  | {
      readonly type: 'job.transition';
      readonly name: string;
      readonly actor: string;
      readonly fromStage: Stage;
      readonly toStage: Stage;
      readonly toStatus: Status;
      readonly seconds: number;
      readonly reviewRound: number;
      readonly band: RiskBand | null;
    }
  | {
      readonly type: 'agent.finished';
      readonly agent: string;
      readonly model: string;
      readonly outcome: string;
      readonly isError: boolean;
      readonly turns: number;
      readonly seconds: number;
      readonly estimatedCostUsd: number;
      /** Null where nobody counted. */
      readonly toolCalls: number | null;
      readonly tokens: number | null;
      readonly peakMb: number | null;
    }
  | { readonly type: 'checks.finished'; readonly outcome: string; readonly seconds: number }
  | { readonly type: 'trouble.recorded'; readonly trouble: string }
  | { readonly type: 'verdict.recorded'; readonly lens: string; readonly verdict: string }
  | ({ readonly type: 'findings.settled'; readonly lens: string } & Omit<Findings, 'reviews'>)
  | { readonly type: 'answer.checked'; readonly agent: string; readonly accepted: boolean }
);

export interface JobRecord {
  readonly job: Job;
  /** Oldest first. */
  readonly history: readonly HistoryEntry[];
}
