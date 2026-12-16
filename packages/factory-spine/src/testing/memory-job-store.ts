import {
  JobExistsError,
  JobFileInvalidError,
  JobLockedError,
  JobNotFoundError,
} from '#spine/errors.ts';
import { assertValidJob } from '#spine/job-file.ts';
import { assertJobId, byAge, type Job } from '#spine/job.ts';
import type { JobStore } from '#spine/job-store.ts';

/** In-memory `JobStore` for tests; passes the same contract suite as the file store. */
export class MemoryJobStore implements JobStore {
  readonly #jobs = new Map<string, Job>();
  readonly #changing = new Set<string>();

  async create(job: Job): Promise<void> {
    await Promise.resolve();
    if (this.#jobs.has(assertJobId(job.id))) {
      throw new JobExistsError(job.id);
    }
    assertValidJob(job, `memory:${job.id}`);
    this.#jobs.set(job.id, job);
  }

  async get(id: string): Promise<Job> {
    await Promise.resolve();
    const job = this.#jobs.get(assertJobId(id));
    if (job === undefined) {
      throw new JobNotFoundError(id);
    }
    return job;
  }

  async list(): Promise<readonly Job[]> {
    await Promise.resolve();
    return [...this.#jobs.values()].sort(byAge);
  }

  /** One change per job at a time, like the file store's lock. */
  async update(id: string, change: (job: Job) => Job): Promise<Job> {
    await this.get(id);
    if (this.#changing.has(id)) {
      throw new JobLockedError(id, `memory:${id}`);
    }
    this.#changing.add(id);
    try {
      const next = change(await this.get(id));
      if (next.id !== id) throw new JobFileInvalidError(`memory:${id}`, `would hold ${next.id}`);
      assertValidJob(next, `memory:${id}`);
      this.#jobs.set(id, next);
      return next;
    } finally {
      this.#changing.delete(id);
    }
  }
}
