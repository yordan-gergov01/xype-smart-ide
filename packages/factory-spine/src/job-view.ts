import { REVIEW_LENSES } from 'factory-pack';
import { JOBS } from 'xype-config';

import { parsePull, PULL_FILE, type OpenedPull } from '#spine/code-host.ts';
import { HOLD_FILE } from '#spine/cut-off-steps.ts';
import { FactoryError } from '#spine/errors.ts';
import type { Holder } from '#spine/held-lock.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import { type Job } from '#spine/job.ts';
import { jobUsage, type JobUsage } from '#spine/job-usage.ts';
import { needsAnswers, OWNER_NOTES, RUN_LOCK } from '#spine/owner-decisions.ts';
import { PREVIEW_REPORT, previewNote } from '#spine/preview-check.ts';
import { CONTESTED, REFUTE } from '#spine/review-steps.ts';
import { jsonLines, RUNS_FILE } from '#spine/run-lines.ts';
import { DISPUTE, LAST_PROBLEM, READ_FIRST, TESTS_DOC } from '#spine/step-context.ts';
import { canSendSpecBack } from '#spine/transitions.ts';
import { REPORT_FILE } from '#spine/verify-report.ts';

/** A job as a person sees it in a list, from its own files only; nothing is changed. */
export interface JobSummary {
  readonly job: Job;
  /** The issue's title: text from outside, to be shown as text only. */
  readonly title: string | undefined;
  /** Some process holds the job's lock: a run, or a decision being taken. */
  readonly running: boolean;
  /** That process, as far as its lock names it. */
  readonly holder: Holder | undefined;
  /** The last run was cut off and left its lock; `recover` makes the job ready again. */
  readonly cutOff: boolean;
  /** What an earlier step changed outside the job; nothing runs until a person has looked. */
  readonly held: string | undefined;
  readonly needsAnswers: boolean;
  readonly canSendSpecBack: boolean;
}

export interface JobDocument {
  /** Its name in the job folder. */
  readonly name: string;
  readonly title: string;
  /** Mostly an agent's words: data, never markup. */
  readonly text: string;
}

export interface JobCost {
  readonly runs: number;
  /** Claude Code's own estimate, not a bill. */
  readonly estimatedUsd: number;
}

export interface JobDetails extends JobSummary {
  readonly pull: OpenedPull | undefined;
  /** What came of the checks before the merge; undefined when the project has none. */
  readonly preview: string | undefined;
  readonly cost: JobCost;
  /** What all runs used of what the job may use; undefined before the first run. */
  readonly usage: JobUsage | undefined;
  readonly documents: readonly JobDocument[];
}

/** The first line after the block's start is the title the spine wrote (issues.ts). */
export function issueTitle(text: string): string | undefined {
  return /^<<<ISSUE-TEXT [0-9a-f]+>>>\nTitle: (.*)$/m.exec(text)?.[1];
}

export async function jobSummary(folder: JobFolder, job: Job): Promise<JobSummary> {
  const [issue, held] = await Promise.all(
    ['issue.md', HOLD_FILE].map((name) => folder.read(job.id, name)),
  );
  const lock = await folder.lock(job.id, RUN_LOCK);
  return {
    job,
    title: issueTitle(issue ?? ''),
    running: lock.kind === 'held',
    holder: lock.kind === 'held' ? lock.holder : undefined,
    cutOff: lock.kind === 'abandoned',
    held: held?.trim(),
    needsAnswers: needsAnswers(job),
    canSendSpecBack: canSendSpecBack(job),
  };
}

/** What a person reads to decide, the most telling first. */
function documentNames(): readonly (readonly [string, string])[] {
  const rounds = Array.from({ length: JOBS.maxReviewRounds }, (_, at) => JOBS.maxReviewRounds - at);
  return [
    [LAST_PROBLEM, 'Last problem'],
    ['spec.md', 'Spec'],
    [REPORT_FILE, 'Browser checks'],
    [PREVIEW_REPORT, 'Browser checks before the merge'],
    ['evidence.md', 'Evidence'],
    [READ_FIRST, 'Read first'],
    ['risk.md', 'Risk'],
    ['rule-band.md', 'Risk rules'],
    [CONTESTED, 'Contested security findings'],
    ...rounds.flatMap((round): [string, string][] => [
      ...REVIEW_LENSES.map((lens): [string, string] => [
        `round-${String(round)}/review-${lens}.md`,
        `Review ${String(round)}: ${lens}`,
      ]),
      [`round-${String(round)}/${REFUTE}`, `Review ${String(round)}: refuter`],
    ]),
    [TESTS_DOC, 'Tests'],
    [DISPUTE, 'Refused tests'],
    ['build.md', 'Build'],
    ['gate.log', 'Checks log'],
    ['intake.md', 'Intake'],
    [OWNER_NOTES, 'Your notes'],
    ['issue.md', 'Issue'],
  ];
}

function openedPull(text: string | undefined): OpenedPull | undefined {
  if (text === undefined) return undefined;
  try {
    return parsePull(text);
  } catch (error) {
    // The merge command refuses such a file and says so; the page still shows the job.
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}

function costOf(runs: string): JobCost {
  // As the hub counts it: a run without a result has the spine's own count.
  const costs = jsonLines(runs)
    .map(({ costUsd, countedUsd }) => costUsd ?? countedUsd)
    .filter((cost) => typeof cost === 'number');
  return { runs: costs.length, estimatedUsd: costs.reduce((sum, cost) => sum + cost, 0) };
}

export async function jobDetails(folder: JobFolder, job: Job): Promise<JobDetails> {
  const read = (name: string): Promise<string | undefined> => folder.read(job.id, name);
  const documents = await Promise.all(
    documentNames().map(async ([name, title]) => ({ name, title, text: (await read(name)) ?? '' })),
  );
  const pull = openedPull(await read(PULL_FILE));
  const summary = await jobSummary(folder, job);
  return {
    ...summary,
    usage: await jobUsage(folder, job, { running: summary.running }),
    pull,
    preview: pull === undefined ? undefined : await previewNote(read, pull.head),
    cost: costOf((await read(RUNS_FILE)) ?? ''),
    documents: documents.filter(({ text }) => text.trim() !== ''),
  };
}
