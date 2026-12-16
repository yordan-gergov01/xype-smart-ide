/** Base of every error the spine raises on purpose. */
export class FactoryError extends Error {
  override name = 'FactoryError';
}

export class InvalidJobIdError extends FactoryError {
  override name = 'InvalidJobIdError';
  readonly value: string;

  constructor(value: string) {
    super(`Not a job id: ${JSON.stringify(value)}. Expected issue-<number>.`);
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

export class JobLockedError extends FactoryError {
  override name = 'JobLockedError';
  readonly lockPath: string;

  constructor(jobId: string, lockPath: string) {
    super(
      `Job ${jobId} is locked by another xype-factory process. If none is running, remove ${lockPath}.`,
    );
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
