import { describe, expect, it } from 'vitest';

import {
  InvalidJobIdError,
  JobExistsError,
  JobFileInvalidError,
  JobLockedError,
  JobNotFoundError,
  TransitionRefusedError,
} from '#spine/errors.ts';
import { newJob, type Job } from '#spine/job.ts';
import type { JobStore } from '#spine/job-store.ts';
import { T0, apply } from '#spine/testing/apply.ts';

const T1 = new Date('2026-12-16T11:00:00Z');

/** The behaviour every `JobStore` adapter must have; run once per adapter. */
export function jobStoreContract(name: string, make: () => Promise<JobStore>): void {
  describe(`${name} (JobStore contract)`, () => {
    it('returns a created job', async () => {
      const store = await make();
      const job = newJob(1, T0);
      await store.create(job);
      expect(await store.get('issue-1')).toEqual(job);
    });

    it('refuses a second job with the same id', async () => {
      const store = await make();
      await store.create(newJob(1, T0));
      await expect(store.create(newJob(1, T1))).rejects.toThrow(JobExistsError);
    });

    it('reports a missing job', async () => {
      const store = await make();
      await expect(store.get('issue-9')).rejects.toThrow(JobNotFoundError);
      await expect(store.update('issue-9', (j) => j)).rejects.toThrow(JobNotFoundError);
    });

    it('keeps the job of a Jira ticket apart from an issue of the same number', async () => {
      const store = await make();
      // A project may well be named ISSUE.
      await store.create(newJob('ISSUE-1', T0));
      await store.create(newJob(1, T1));
      expect((await store.get('jira-issue-1')).issue).toBe('ISSUE-1');
      expect((await store.get('issue-1')).issue).toBe(1);
      expect((await store.list()).map((j) => j.id)).toEqual(['jira-issue-1', 'issue-1']);
    });

    it('refuses anything that is no job id', async () => {
      const store = await make();
      for (const id of [
        '../x',
        'issue-1/../../x',
        'issue-0',
        'issue-01',
        'ISSUE-1',
        'jira-ABC-1',
        'jira-abc-01',
        'jira-1-1',
        'abc-1',
        '',
      ]) {
        await expect(store.get(id)).rejects.toThrow(InvalidJobIdError);
      }
    });

    changes(make);
    writes(make);
  });
}

function changes(make: () => Promise<JobStore>): void {
  describe('listing and changes', () => {
    it('lists jobs oldest first', async () => {
      const store = await make();
      expect(await store.list()).toEqual([]);
      await store.create(newJob(2, T1));
      await store.create(newJob(1, T0));
      expect((await store.list()).map((j) => j.id)).toEqual(['issue-1', 'issue-2']);
    });

    it('stores the result of an update', async () => {
      const store = await make();
      await store.create(newJob(1, T0));
      const next = await store.update('issue-1', (j) => apply(j, { type: 'intake.accepted' }, T1));
      expect(next.stage).toBe('spec');
      expect(await store.get('issue-1')).toEqual(next);
    });

    it('keeps the job unchanged when the change is refused', async () => {
      const store = await make();
      const job = newJob(1, T0);
      await store.create(job);
      await expect(
        store.update('issue-1', (j) => apply(j, { type: 'merge.done' }, T1)),
      ).rejects.toThrow(TransitionRefusedError);
      expect(await store.get('issue-1')).toEqual(job);
    });
  });
}

function writes(make: () => Promise<JobStore>): void {
  describe('writes', () => {
    it('never loses one of two overlapping updates', async () => {
      const store = await make();
      await store.create(newJob(1, T0));
      const results = await Promise.allSettled([
        store.update('issue-1', (j) => apply(j, { type: 'intake.accepted' }, T1)),
        store.update('issue-1', (j) => apply(j, { type: 'intake.accepted' }, T1)),
      ]);
      const done = results.filter((r) => r.status === 'fulfilled');
      expect(done).toHaveLength(1);
      const refused = results.find((r) => r.status === 'rejected');
      expect(refused?.reason).toBeInstanceOf(Error);
      expect(
        [JobLockedError, TransitionRefusedError].some((e) => refused?.reason instanceof e),
      ).toBe(true);
      expect((await store.get('issue-1')).history).toHaveLength(1);
    });

    it('refuses to store a job it could not read back', async () => {
      const store = await make();
      const job = newJob(1, T0);
      await store.create(job);
      for (const change of [
        (j: Job): Job => ({ ...j, reviewRound: 3 }),
        (j: Job): Job => ({ ...j, id: 'issue-2', issue: 2 }),
        (j: Job): Job => ({ ...j, updatedAt: 'yesterday' }),
      ]) {
        await expect(store.update('issue-1', change)).rejects.toThrow(JobFileInvalidError);
      }
      await expect(store.create({ ...newJob(2, T0), issue: 3 })).rejects.toThrow(
        JobFileInvalidError,
      );
      expect(await store.get('issue-1')).toEqual(job);
    });
  });
}
