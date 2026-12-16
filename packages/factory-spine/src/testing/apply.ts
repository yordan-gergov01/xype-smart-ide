import type { Job } from '#spine/job.ts';
import { actorOf, applyEvent, type FactoryEvent } from '#spine/transitions.ts';

export const T0 = new Date('2026-12-16T10:00:00Z');

/** Sends `event` as the sender the transition table names; for tests only. */
export function apply(job: Job, event: FactoryEvent, now: Date = T0): Job {
  return applyEvent(job, event, actorOf(event.type), now);
}
