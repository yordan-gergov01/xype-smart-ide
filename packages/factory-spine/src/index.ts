// The spine's public interface (rule 03); other packages import only from here.
export { systemClock, type Clock } from '#spine/clock.ts';
export {
  ConfigInvalidError,
  FactoryError,
  InvalidJobIdError,
  JobExistsError,
  JobFileInvalidError,
  JobLockedError,
  JobNotFoundError,
  OverlayExistsError,
  OverlayIgnoredError,
  ProjectNotFoundError,
  RunnerAbortedError,
  RunnerError,
  RunnerRefusedError,
  TransitionRefusedError,
  UnsafePathError,
} from '#spine/errors.ts';
export {
  BILLING_VARIABLES,
  ClaudeProcessRunner,
  type ClaudeProcessRunnerOptions,
  type Executable,
} from '#spine/claude-process-runner.ts';
export {
  AGENT_STAGES,
  parseFactoryConfig,
  type AgentStage,
  type FactoryConfig,
  type StageLimits,
} from '#spine/factory-config.ts';
export { FsJobStore } from '#spine/fs-job-store.ts';
export { initProject } from '#spine/init.ts';
export {
  MAX_REVIEW_ROUNDS,
  RISK_BANDS,
  STAGES,
  STATUSES,
  isJobId,
  type Actor,
  type HistoryEntry,
  type Job,
  type RiskBand,
  type Stage,
  type Status,
} from '#spine/job.ts';
export type { JobStore } from '#spine/job-store.ts';
export {
  PERMISSION_MODES,
  type ClaudeRunner,
  type PermissionMode,
  type StageResult,
  type StageRun,
} from '#spine/runner.ts';
export { Spine } from '#spine/spine.ts';
export { actorOf, type EventType, type FactoryEvent } from '#spine/transitions.ts';
