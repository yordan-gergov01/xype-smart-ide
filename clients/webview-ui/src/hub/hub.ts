// What the dashboard needs from the hub. The views know only this interface, so the same
// build can run on another transport inside the IDE (ADR-0051).

export const STAGES = [
  'intake',
  'spec',
  'spec-approval',
  'tests',
  'build',
  'gate',
  'review',
  'risk',
  'pr',
  'merge',
  'verify',
] as const;
export type Stage = (typeof STAGES)[number];

export const STATUSES = ['active', 'waiting-human', 'needs-human', 'done', 'rejected'] as const;
export type Status = (typeof STATUSES)[number];

export const RISK_BANDS = ['low', 'medium', 'high'] as const;
export type RiskBand = (typeof RISK_BANDS)[number];

export const EVENT_TYPES = [
  'job.created',
  'job.transition',
  'agent.finished',
  'verdict.recorded',
  'checks.finished',
  'trouble.recorded',
  'findings.settled',
  'answer.checked',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** An issue or a pull request; `url` is always https on github.com. */
export interface GithubLink {
  readonly number: number;
  readonly url: string;
}

export interface Job {
  readonly id: string;
  readonly repository: string;
  readonly issue: GithubLink;
  readonly pr: GithubLink | null;
  readonly stage: Stage;
  readonly status: Status;
  readonly reviewRound: number;
  /** The assessed band, or before that the band of the rules. */
  readonly band: RiskBand | null;
  readonly estimatedCostUsd: number;
  readonly createdAt: Date;
  /** When the job entered its stage and status. */
  readonly updatedAt: Date;
}

export interface BoardColumn {
  readonly stage: Stage;
  /** May be more than `jobs`: the hub sends the newest ones. */
  readonly total: number;
  readonly jobs: readonly Job[];
}

export interface Board {
  readonly columns: readonly BoardColumn[];
}

/** Whole UTC days, both included, as `YYYY-MM-DD`. */
export interface Period {
  readonly first: string;
  readonly last: string;
}

export interface Spend {
  readonly runs: number;
  readonly estimatedCostUsd: number;
}

export interface Spending extends Period {
  readonly total: Spend;
  readonly byModel: readonly (Spend & { readonly model: string })[];
  readonly byStage: readonly (Spend & { readonly stage: Stage })[];
  /** Only the days with runs. */
  readonly byDay: readonly (Spend & { readonly day: string })[];
}

/** The median and the 90th percentile over the jobs. */
export interface Spread {
  readonly medianSeconds: number;
  readonly p90Seconds: number;
}

export interface StageTime {
  readonly stage: Stage;
  readonly jobs: number;
  readonly working: Spread;
  readonly waiting: Spread;
}

export interface CycleTime extends Period {
  readonly jobs: number;
  /** Null when no job was merged in the period. */
  readonly total: Spread | null;
  readonly waiting: Spread | null;
  readonly stages: readonly StageTime[];
}

/** `hits` of `of`; when `of` is 0 there was nothing to count. */
export interface Share {
  readonly hits: number;
  readonly of: number;
}

export interface JobResults {
  readonly merged: number;
  /** Refused by intake or cancelled. */
  readonly rejected: number;
  readonly firstTime: { readonly spec: Share; readonly checks: Share; readonly review: Share };
  readonly untouched: Share;
  readonly stopped: Share;
  readonly rebuilt: Share;
  readonly extraBuilds: number;
  readonly escaped: Share;
}

/** Medians over the merged jobs with a recorded agent run. */
export interface MergedWork {
  readonly jobs: number;
  readonly turns: number;
  readonly agentSeconds: number;
  readonly estimatedCostUsd: number;
}

export interface ChecksCount {
  readonly passed: number;
  readonly failed: number;
  readonly timedOut: number;
  readonly stopped: number;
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

/** Over the jobs that ended in the period; `docs/interfaces.md` defines each number. */
export interface Evaluation extends Period {
  readonly jobs: JobResults;
  readonly mergedWork: MergedWork | null;
  /** Null when no rejected job has a recorded run. */
  readonly rejectedCostUsd: number | null;
  readonly checks: ChecksCount;
  readonly agents: readonly AgentWork[];
  readonly lenses: readonly LensWork[];
}

export interface Credentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** `ready` comes first; then one item per factory event, in the hub's order. */
export type LiveItem = 'ready' | EventType;

export interface Hub {
  /** `SignInRefusedError` for wrong credentials; `SignedOutError` if overtaken by another. */
  signIn(credentials: Credentials): Promise<void>;
  signOut(): void;
  signedIn(): boolean;
  /** Calls back when `signedIn` changes, whatever caused it; returns the unsubscribe. */
  onSession(listener: () => void): () => void;

  // Every read fails with a `HubError`, or with the signal's reason once it is aborted.
  board(signal: AbortSignal): Promise<Board>;
  spending(period: Period, signal: AbortSignal): Promise<Spending>;
  cycleTime(period: Period, signal: AbortSignal): Promise<CycleTime>;
  evaluation(period: Period, signal: AbortSignal): Promise<Evaluation>;
  /** The team's events from now on. It ends from time to time; the caller opens it again. */
  follow(signal: AbortSignal): AsyncIterable<LiveItem>;
}
