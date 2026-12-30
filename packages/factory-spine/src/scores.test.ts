import { appendFile, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import { jobRecords, scoresText } from '#spine/cli-scores.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { newJob, type Job } from '#spine/job.ts';
import { scoresOf, type JobRecord } from '#spine/scores.ts';
import { Spine } from '#spine/spine.ts';
import { SAMPLE_CHANGES, SAMPLE_PASS } from '#spine/testing/fake-agents.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { removeTestDir } from '#spine/testing/git-repo.ts';
import { repo, throughApproval, useSampleFactory } from '#spine/testing/orchestrator-harness.ts';
import { applyEvent, actorOf, type FactoryEvent } from '#spine/transitions.ts';

const NOW = new Date('2026-12-24T10:00:00Z');
const NONE = { lenses: [], unread: 0 };

/** A job after these events, by the real transition table. */
const after = (issue: number, ...events: readonly FactoryEvent[]): Job =>
  events.reduce<Job>(
    (job, event) => applyEvent(job, event, actorOf(event.type), NOW),
    newJob(issue, NOW),
  );

const TO_APPROVAL: readonly FactoryEvent[] = [
  { type: 'intake.accepted' },
  { type: 'spec.written' },
];
const TO_GATE: readonly FactoryEvent[] = [
  ...TO_APPROVAL,
  { type: 'spec.approved' },
  { type: 'tests.written' },
  { type: 'build.done' },
];
const PASS_GATE: FactoryEvent = { type: 'gate.passed', band: 'low' };
const TO_MERGED: readonly FactoryEvent[] = [
  { type: 'review.passed' },
  { type: 'risk.assessed', band: 'low' },
  { type: 'pr.opened' },
  { type: 'merge.done' },
];

const record = (job: Job, costs: readonly number[] = []): JobRecord => ({
  job,
  runs: costs.map((costUsd) => ({
    agent: 'builder',
    subtype: 'success',
    isError: false,
    turns: 4,
    costUsd,
  })),
  reviews: NONE,
});

describe('scoresOf', () => {
  it('says there is nothing to score without jobs', () => {
    expect(scoresText(scoresOf([]), { held: 0, unreadable: 0 })).toEqual(['No jobs to score yet.']);
    expect(scoresOf([]).medianMergedUsd).toBeUndefined();
  });

  it('counts what went right the first time, of the jobs that got that far', () => {
    const smooth = after(1, ...TO_GATE, PASS_GATE, ...TO_MERGED);
    const rough = after(
      2,
      ...TO_APPROVAL,
      { type: 'spec.changes-requested' },
      { type: 'spec.written' },
      { type: 'spec.approved' },
      { type: 'tests.written' },
      { type: 'build.done' },
      { type: 'gate.failed' },
      { type: 'build.done' },
      PASS_GATE,
      { type: 'review.changes' },
      { type: 'build.done' },
      PASS_GATE,
      ...TO_MERGED,
    );
    const waits = after(3, ...TO_APPROVAL);
    const found = scoresOf([smooth, rough, waits].map((job) => record(job)));
    expect(found).toMatchObject({
      jobs: 3,
      merged: 2,
      stopped: 0,
      specFirstTime: { hits: 1, of: 2 },
      gateFirstTime: { hits: 1, of: 2 },
      reviewFirstTime: { hits: 1, of: 2 },
      mergedUntouched: { hits: 1, of: 2 },
      stops: 0,
    });
  });

  it('counts the stops for a person, and a merge after one as helped', () => {
    const helped = after(
      1,
      ...TO_GATE,
      { type: 'stage.failed' },
      { type: 'resume' },
      PASS_GATE,
      ...TO_MERGED,
    );
    const asked = after(2, { type: 'intake.needs-info' });
    const found = scoresOf([record(helped), record(asked)]);
    expect(found.stops).toBe(2);
    expect(found.mergedUntouched).toEqual({ hits: 0, of: 1 });
    // The checks broke down at first; that they passed after a person's help is no first pass.
    expect(found.gateFirstTime).toEqual({ hits: 0, of: 1 });
  });

  it.each([
    ['allowed a job more', [{ type: 'limit.reached' }, { type: 'limit.raised' }, PASS_GATE]],
    ['had the checks run again', [{ type: 'gate.failed' }, { type: 'checks.again' }, PASS_GATE]],
  ] satisfies [string, FactoryEvent[]][])(
    'counts a merge as helped when a person %s',
    (_, steps) => {
      const job = after(1, ...TO_GATE, ...steps, ...TO_MERGED);
      expect(scoresOf([record(job)]).mergedUntouched).toEqual({ hits: 0, of: 1 });
    },
  );

  it('keeps a first approval when the pull request sends the spec back', () => {
    const back = after(
      1,
      ...TO_GATE,
      PASS_GATE,
      ...TO_MERGED.slice(0, 3),
      { type: 'spec.changes-requested' },
      { type: 'spec.written' },
      { type: 'spec.approved' },
      { type: 'tests.written' },
      { type: 'build.done' },
      PASS_GATE,
      ...TO_MERGED,
    );
    const found = scoresOf([record(back)]);
    expect(found.specFirstTime).toEqual({ hits: 1, of: 1 });
    expect(found.mergedUntouched).toEqual({ hits: 0, of: 1 });
  });

  it('counts a spec the person cancelled as not approved', () => {
    const found = scoresOf([
      record(after(1, ...TO_APPROVAL, { type: 'cancel' })),
      record(after(2, { type: 'intake.rejected' })),
    ]);
    expect(found.specFirstTime).toEqual({ hits: 0, of: 1 });
    expect(found.stopped).toBe(2);
  });

  it('keeps the money of merged and stopped jobs apart', () => {
    const merged = (issue: number): Job => after(issue, ...TO_GATE, PASS_GATE, ...TO_MERGED);
    const found = scoresOf([
      record(merged(1), [1, 2]),
      record(merged(2), [5]),
      record(after(3, { type: 'intake.accepted' }, { type: 'cancel' }), [0.5]),
      record(after(4, { type: 'intake.accepted' }), [9]),
    ]);
    expect(found).toMatchObject({ medianMergedUsd: 4, stoppedUsd: 0.5, stopped: 1 });
    expect(found.agents).toEqual([
      { agent: 'builder', runs: 5, failed: 0, hitLimit: 0, medianTurns: 4, costUsd: 17.5 },
    ]);
  });

  it('shows runs that used up their turns or budget', () => {
    const base = record(newJob(1, NOW), [1, 1, 1, 1]);
    const ends = ['success', 'error_max_turns', 'error_max_budget_usd', 'error_during_execution'];
    const runs = base.runs.map((run, at) => ({
      ...run,
      subtype: ends[at] ?? '',
      isError: at > 0,
    }));
    expect(scoresOf([{ ...base, runs }]).agents[0]).toMatchObject({ failed: 3, hitLimit: 2 });
  });
});

/** Every file of a project's jobs with its text. */
async function jobFiles(root: string): Promise<Record<string, string>> {
  const jobs = join(root, '.factory', 'jobs');
  const found = await readdir(jobs, { recursive: true, withFileTypes: true });
  const files = found.filter((entry) => entry.isFile()).map((e) => join(e.parentPath, e.name));
  return Object.fromEntries(
    await Promise.all(files.map(async (file) => [file, await readFile(file, 'utf8')] as const)),
  );
}

async function printed(root: string): Promise<string> {
  const out: string[] = [];
  const add = (line: string): number => out.push(line);
  const code = await main(['scores', '--root', root], {
    out: add,
    err: add,
    interactive: false,
    cwd: root,
  });
  expect(code).toBe(0);
  return out.join('\n');
}

describe('xype-factory scores', () => {
  const ID = 'issue-5';
  let root: string;
  let folder: JobFolder;
  let spine: Spine;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'xype-scores-'));
    folder = new JobFolder(root);
    spine = new Spine(new FsJobStore(root), new FakeClock());
    await spine.create(5);
  });

  afterEach(() => removeTestDir(root));

  it('shows what each reviewer found and the refuter rejected, and changes no file', async () => {
    const answers =
      'VERDICT: CHANGES\n\n## Answers\n\n### code F1: stands\n\nReal.\n\n' +
      '### tests F1: refuted\n\nCovered.\n';
    await folder.write(ID, 'round-1/review-code.md', SAMPLE_CHANGES);
    await folder.write(ID, 'round-1/review-tests.md', SAMPLE_CHANGES);
    await folder.write(ID, 'round-1/refute.md', answers);
    await folder.write(ID, 'round-2/review-code.md', SAMPLE_PASS);
    await folder.write(ID, 'round-2/review-tests.md', '');
    const before = await jobFiles(root);
    const text = await printed(root);
    expect(await jobFiles(root)).toEqual(before);
    expect(text).toMatch(/code +2 +1 +0 +0\n/);
    expect(text).toMatch(/tests +1 +1 +1 +0\n/);
    expect(text).not.toContain('left out');
  });

  it('leaves out held and unreadable jobs, says so, and scores the others', async () => {
    await spine.create(6);
    await folder.write('issue-6', 'integrity-hold.txt', 'git/hooks\n');
    await spine.create(7);
    await folder.write('issue-7', 'runs.jsonl', 'x'.repeat(1024 * 1024 + 1));
    const text = await printed(root);
    expect(text).toContain('Jobs: 1 (0 merged, 0 stopped, 1 open)');
    expect(text).toContain('Left out, held by the integrity check: 1');
    expect(text).toContain('Left out, files that cannot be read: 1');
  });

  it('counts a round it cannot read instead of failing', async () => {
    await folder.write(ID, 'round-1/review-code.md', 'VERDICT: PASS\n\nNo sections.\n');
    // A finding nobody answered yet.
    await folder.write(ID, 'round-2/review-code.md', SAMPLE_CHANGES);
    const text = await printed(root);
    expect(text).toContain('Rounds left out as unfinished: 2');
    expect(text).not.toContain('Reviewer');
  });

  it('ignores a run line that is still being written or is of another shape', async () => {
    const good = '{"agent":"intake","subtype":"success","isError":false,"turns":2,"costUsd":0.5}\n';
    await folder.write(ID, 'runs.jsonl', `${good}{"agent":"\\u001b[31m","turns":1}\n[]\n`);
    await appendFile(folder.path(ID, 'runs.jsonl'), '{"agent":"spec-wri');
    const { records } = await jobRecords(folder, await spine.list());
    expect(records[0]?.runs).toHaveLength(1);
  });
});

describe('the scores of a job the orchestrator ran', () => {
  useSampleFactory();

  it('come from the files it really writes', async () => {
    await throughApproval();
    const text = await printed(repo);
    expect(text).toContain('Jobs: 1 (0 merged, 0 stopped, 1 open)');
    expect(text).toMatch(/Spec approved as first written: +1 of 1 \(100%\)/);
    expect(text).toMatch(/Checks passed the first time: +1 of 1 \(100%\)/);
    expect(text).toMatch(/Review passed in its first round: +1 of 1 \(100%\)/);
    expect(text).toMatch(/Median cost of a merged job: +no data yet/);
    for (const agent of ['intake', 'spec-writer', 'builder', 'reviewer-code', 'risk-assessor']) {
      expect(text).toMatch(new RegExp(`${agent} +1 +0 +0 `));
    }
    expect(text).toMatch(/code +1 +0 +0 +0/);
  }, 60_000);
});
