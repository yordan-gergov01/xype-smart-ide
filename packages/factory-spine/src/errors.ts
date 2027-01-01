/** Base of every error the spine raises on purpose. */
export class FactoryError extends Error {
  override name = 'FactoryError';
}

export class InvalidJobIdError extends FactoryError {
  override name = 'InvalidJobIdError';
  readonly value: string;

  constructor(value: string) {
    super(`Not a job id: ${JSON.stringify(value)}. Expected issue-<number> or jira-<key>.`);
    this.value = value;
  }
}

export class TransitionRefusedError extends FactoryError {
  override name = 'TransitionRefusedError';
  readonly jobId: string;
  readonly stage: string;
  readonly status: string;
  readonly event: string;

  constructor(
    job: { readonly id: string; readonly stage: string; readonly status: string },
    event: string,
    reason: string,
  ) {
    super(`Job ${job.id} is at ${job.stage} / ${job.status}: ${event} refused: ${reason}.`);
    this.jobId = job.id;
    this.stage = job.stage;
    this.status = job.status;
    this.event = event;
  }
}

export class JobNotFoundError extends FactoryError {
  override name = 'JobNotFoundError';
  readonly jobId: string;

  constructor(jobId: string) {
    super(`Job ${jobId} does not exist.`);
    this.jobId = jobId;
  }
}

export class JobExistsError extends FactoryError {
  override name = 'JobExistsError';
  readonly jobId: string;

  constructor(jobId: string) {
    super(`Job ${jobId} already exists.`);
    this.jobId = jobId;
  }
}

/** Held by a program here, left behind, or held in a system whose programs cannot be seen. */
export type LockedHow = 'held' | 'abandoned' | 'elsewhere';

const LOCKED: Readonly<Record<LockedHow, (id: string, lock: string) => string>> = {
  held: (id) => `${id} is running, or changed by another program just now; stop it or wait`,
  abandoned: (id) => `the last run of ${id} was cut off; recover ${id} makes it ready again`,
  elsewhere: (id, lock) =>
    `${id} is held by a program in WSL, a container or on another computer: stop or recover it ` +
    `there. Only when that system is gone for good, delete ${lock}`,
};

export class JobLockedError extends FactoryError {
  override name = 'JobLockedError';
  readonly lockPath: string;

  constructor(jobId: string, lockPath: string, how: LockedHow = 'held') {
    super(LOCKED[how](jobId, lockPath));
    this.lockPath = lockPath;
  }
}

export class JobFileInvalidError extends FactoryError {
  override name = 'JobFileInvalidError';
  readonly path: string;

  constructor(path: string, problem: string) {
    super(`${path} is not a valid job file: ${problem}.`);
    this.path = path;
  }
}

/** A job folder or file is a link or not what it should be; the spine never follows it. */
export class UnsafePathError extends FactoryError {
  override name = 'UnsafePathError';
  readonly path: string;

  constructor(path: string) {
    super(`${path} must be a real folder or file, not a link. Remove it and try again.`);
    this.path = path;
  }
}

/** A stage run could not finish: `claude` did not start, or ended without a result. */
export class RunnerError extends FactoryError {
  override name = 'RunnerError';
  readonly exitCode: number | null;
  readonly signal: string | null;
  /**
   * The last part of stderr, for diagnosis on this machine only. Not enumerable, so
   * logging or serialising the error never prints it; never forward it.
   */
  declare readonly stderrTail: string;

  constructor(message: string, ending: RunnerEnding = {}) {
    super(message);
    this.exitCode = ending.exitCode ?? null;
    this.signal = ending.signal ?? null;
    Object.defineProperty(this, 'stderrTail', {
      value: ending.stderrTail ?? '',
      enumerable: false,
    });
  }
}

/** The session did work and then ended with an error: what it was given can be the reason. */
export class SessionFailedError extends RunnerError {
  override name = 'SessionFailedError';
}

export interface RunnerEnding {
  readonly exitCode?: number | null;
  readonly signal?: string | null;
  readonly stderrTail?: string;
}

/** The stage run was stopped through its abort signal. */
export class RunnerAbortedError extends FactoryError {
  override name = 'RunnerAbortedError';
}

/**
 * The closed box could not be had or stopped working (Docker is missing or does not run, the
 * image cannot be made). Nothing is ever run without it (ADR-0058).
 */
export class BoxError extends FactoryError {
  override name = 'BoxError';
}

/** The runner refused to start or continue a run that would break a rule (ADR-0041). */
export class RunnerRefusedError extends FactoryError {
  override name = 'RunnerRefusedError';
}

/** `.factory/config.json` is not what the factory expects; the message never quotes it. */
export class ConfigInvalidError extends FactoryError {
  override name = 'ConfigInvalidError';

  constructor(problem: string) {
    super(`.factory/config.json is not valid: ${problem}.`);
  }
}

/** The models the person chose cannot be read, or a name cannot be a model. */
export class ModelChoiceError extends FactoryError {
  override name = 'ModelChoiceError';
}

/** `init` found an overlay file already there; it writes nothing rather than overwrite. */
export class OverlayExistsError extends FactoryError {
  override name = 'OverlayExistsError';
  readonly path: string;

  constructor(path: string) {
    super(`${path} already exists; init writes nothing over an overlay.`);
    this.path = path;
  }
}

/** The project folder given with `--root` does not exist or is not a folder. */
export class ProjectNotFoundError extends FactoryError {
  override name = 'ProjectNotFoundError';
  readonly path: string;

  constructor(path: string) {
    super(`${path}: no such project folder`);
    this.path = path;
  }
}

/** `.gitignore` ignores all of `.factory`, so the overlay would never be committed. */
export class OverlayIgnoredError extends FactoryError {
  override name = 'OverlayIgnoredError';
  readonly path: string;

  constructor(path: string) {
    super(`${path} ignores all of .factory; ignore only .factory/jobs/ and run init again.`);
    this.path = path;
  }
}

/** The gate refused a run that would break a rule (paths, timeout); nothing started. */
export class GateRefusedError extends FactoryError {
  override name = 'GateRefusedError';
}

/** The gate run was stopped through its abort signal. */
export class GateAbortedError extends FactoryError {
  override name = 'GateAbortedError';
}

/** `.factory/risk.json` is not what the factory expects; the message never quotes it. */
export class RiskRulesInvalidError extends FactoryError {
  override name = 'RiskRulesInvalidError';

  constructor(problem: string) {
    super(`.factory/risk.json is not valid: ${problem}.`);
  }
}

/** `claude` is missing, could not report its sign-in, or is signed in a way XYPE refuses. */
export class ClaudeAuthError extends FactoryError {
  override name = 'ClaudeAuthError';
}

/** A git command the spine runs failed; the message names the step, never file content. */
export class GitError extends FactoryError {
  override name = 'GitError';
}

/** An earlier step changed something outside its job; a person must look before it runs on. */
export class IntegrityHoldError extends FactoryError {
  override name = 'IntegrityHoldError';
}

/** An agent's output file is missing or not what its stage requires. */
export class StageOutputError extends FactoryError {
  override name = 'StageOutputError';
}

/** The job used up what all its runs may use together; a person may allow more. */
export class JobLimitError extends FactoryError {
  override name = 'JobLimitError';
}

/** An agent's document has the wrong form; the agent can be asked for it once more. */
export class DocumentRefusedError extends StageOutputError {
  override name = 'DocumentRefusedError';
  /** The refused text, when only its first line was wrong and nobody has seen it yet. */
  readonly text: string | undefined;

  constructor(message: string, text?: string) {
    super(message);
    this.text = text;
  }
}

/** An issue may not enter the factory (closed, no label, its author cannot write). */
export class IssueRefusedError extends FactoryError {
  override name = 'IssueRefusedError';
}

/** A source of work could not answer (gh missing, signed out, offline, bad output). */
export class InboundSourceError extends FactoryError {
  override name = 'InboundSourceError';
}

/** It may answer later: it asked to wait, was broken for a moment or out of reach. */
export class SourceBusyError extends InboundSourceError {
  override name = 'SourceBusyError';
  /** How long it asked to be left alone. */
  readonly afterMs: number;

  constructor(message: string, afterMs = 0) {
    super(message);
    this.afterMs = afterMs;
  }
}

/** The code host could not do what the spine asked (gh missing, signed out, offline, refused). */
export class CodeHostError extends FactoryError {
  override name = 'CodeHostError';
}

/** The configured address or the browser did not work, so nothing was checked. */
export class BrowserCheckError extends FactoryError {
  override name = 'BrowserCheckError';
}

/** The address works and shows another commit: nothing failed, it is only too early. */
export class NotDeployedError extends BrowserCheckError {
  override name = 'NotDeployedError';
}

/** The store of the test account could not be used, or has none that fits; never says more. */
export class AccountStoreError extends FactoryError {
  override name = 'AccountStoreError';
}
