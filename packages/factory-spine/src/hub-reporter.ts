import type { ReviewLens } from 'factory-pack';

import { parsePull, PULL_FILE } from '#spine/code-host.ts';
import {
  agentEvent,
  answerEvent,
  checksEvent,
  createdEvent,
  findingsEvent,
  transitionEvent,
  troubleEvent,
  verdictEvent,
  type HubEvent,
} from '#spine/hub-events.ts';
import type { HubSender } from '#spine/hub-sender.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { AgentRun, Answer, ChecksRun, JobObserver, ReviewWord } from '#spine/job-observer.ts';
import type { Job } from '#spine/job.ts';
import type { LensTally } from '#spine/review-docs.ts';
import type { Trouble } from '#spine/run-facts.ts';
import type { FactoryEvent } from '#spine/transitions.ts';

export interface HubReporterDeps {
  /** GitHub `owner/name` of the project's origin. */
  readonly repository: string;
  readonly folder: JobFolder;
  readonly sender: HubSender;
}

/**
 * Reports jobs to the hub (ADR-0053): turns what happened into events and hands them to the
 * sender, which takes a moment on the local disk. Whatever goes wrong here ends here: a job
 * never fails, waits or changes because of the hub.
 */
export class HubReporter implements JobObserver {
  readonly #deps: HubReporterDeps;

  constructor(deps: HubReporterDeps) {
    this.#deps = deps;
  }

  created(job: Job): Promise<void> {
    return this.#report(() => createdEvent(this.#deps.repository, job));
  }

  moved(before: Job, event: FactoryEvent, after: Job): Promise<void> {
    return this.#report(async () => {
      const pr = event.type === 'pr.opened' ? await this.#pullNumber(after.id) : undefined;
      return transitionEvent(this.#deps.repository, { before, event, after }, pr);
    });
  }

  agentRan(job: Job, run: AgentRun): Promise<void> {
    return this.#report(() => agentEvent(this.#deps.repository, job, run));
  }

  checksRan(job: Job, run: ChecksRun): Promise<void> {
    return this.#report(() => checksEvent(this.#deps.repository, job, run));
  }

  troubled(job: Job, trouble: Trouble, at: Date): Promise<void> {
    return this.#report(() => troubleEvent(this.#deps.repository, job, trouble, at));
  }

  reviewed(job: Job, lens: ReviewLens, verdict: ReviewWord, at: Date): Promise<void> {
    return this.#report(() => verdictEvent(this.#deps.repository, job, { lens, verdict, at }));
  }

  settled(job: Job, tally: LensTally, at: Date): Promise<void> {
    return this.#report(() => findingsEvent(this.#deps.repository, job, tally, at));
  }

  answered(job: Job, answer: Answer, at: Date): Promise<void> {
    return this.#report(() => answerEvent(this.#deps.repository, job, answer, at));
  }

  /** The number is a detail; without it the transition itself is still reported. */
  async #pullNumber(id: string): Promise<number | undefined> {
    try {
      return parsePull((await this.#deps.folder.read(id, PULL_FILE)) ?? '').number;
    } catch {
      return undefined;
    }
  }

  async #report(make: () => HubEvent | Promise<HubEvent>): Promise<void> {
    try {
      await this.#deps.sender.add(await make());
    } catch {
      // The hub is a view of the job, not a part of it: the job goes on without this event,
      // and the next transition brings the hub's view up to date again.
    }
  }
}
