import type { Clock } from '#spine/clock.ts';
import { newJob, type Actor, type Job } from '#spine/job.ts';
import type { JobStore } from '#spine/job-store.ts';
import { applyEvent, type FactoryEvent } from '#spine/transitions.ts';

/**
 * The spine's public face: creates jobs and moves them through the transition table.
 * The spine's own code uses `send`; only a person's action (the CLI at a terminal, later
 * the Factory panel) uses `decide`. Each refuses the other's events.
 */
export class Spine {
  readonly #store: JobStore;
  readonly #clock: Clock;

  constructor(store: JobStore, clock: Clock) {
    this.#store = store;
    this.#clock = clock;
  }

  async create(issue: number): Promise<Job> {
    const job = newJob(issue, this.#clock.now());
    await this.#store.create(job);
    return job;
  }

  get(id: string): Promise<Job> {
    return this.#store.get(id);
  }

  list(): Promise<readonly Job[]> {
    return this.#store.list();
  }

  /** An event of the spine's own stages; a refused event leaves the job as it was. */
  send(id: string, event: FactoryEvent): Promise<Job> {
    return this.#apply(id, event, 'spine');
  }

  /** A person's decision: approve or send back a spec, record a merge, resume, cancel. */
  decide(id: string, event: FactoryEvent): Promise<Job> {
    return this.#apply(id, event, 'human');
  }

  #apply(id: string, event: FactoryEvent, by: Actor): Promise<Job> {
    return this.#store.update(id, (job) => applyEvent(job, event, by, this.#clock.now()));
  }
}
