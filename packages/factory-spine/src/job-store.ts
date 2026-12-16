import type { Job } from '#spine/job.ts';

/**
 * Where jobs live. The spine is its only user (ADR-0042). Every method refuses an invalid
 * job id before it touches storage.
 */
export interface JobStore {
  /** Stores a new job; `JobExistsError` if one with that id exists. */
  create(job: Job): Promise<void>;
  /** `JobNotFoundError` if absent, `JobFileInvalidError` if its file is broken. */
  get(id: string): Promise<Job>;
  /** Every job, oldest first. */
  list(): Promise<readonly Job[]>;
  /**
   * Reads the job, applies `change` and stores the result as one step that no other
   * writer can interleave. Nothing is stored when `change` throws.
   */
  update(id: string, change: (job: Job) => Job): Promise<Job>;
}
