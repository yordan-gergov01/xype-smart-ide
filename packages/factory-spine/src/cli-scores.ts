import { HOLD_FILE } from '#spine/cut-off-steps.ts';
import { UnsafePathError } from '#spine/errors.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
import { RUNS_FILE } from '#spine/orchestrator.ts';
import { reviewTally } from '#spine/review-tally.ts';
import { runLines } from '#spine/run-lines.ts';
import { scoresOf, type JobRecord, type Scores, type Share } from '#spine/scores.ts';

const usd = (value: number): string => `$${value.toFixed(2)}`;

const shareText = ({ hits, of }: Share): string =>
  of === 0
    ? 'no data yet'
    : `${String(hits)} of ${String(of)} (${String(Math.floor((100 * hits) / of))}%)`;

/** Rows of cells as columns, the first one to the left and numbers to the right. */
function table(rows: readonly (readonly string[])[]): readonly string[] {
  const widths = (rows[0] ?? []).map((_, at) =>
    Math.max(...rows.map((row) => (row[at] ?? '').length)),
  );
  return rows.map((row) =>
    row
      .map((cell, at) => (at === 0 ? cell.padEnd(widths[at] ?? 0) : cell.padStart(widths[at] ?? 0)))
      .join('  '),
  );
}

function jobLines(scores: Scores): readonly string[] {
  const { jobs, merged, stopped, stops, medianMergedUsd } = scores;
  const open = jobs - merged - stopped;
  const cost = medianMergedUsd === undefined ? 'no data yet' : usd(medianMergedUsd);
  return [
    `Jobs: ${String(jobs)} (${String(merged)} merged, ${String(stopped)} stopped, ${String(open)} open)`,
    '',
    `  Spec approved as first written:    ${shareText(scores.specFirstTime)}`,
    `  Checks passed the first time:      ${shareText(scores.gateFirstTime)}`,
    `  Review passed in its first round:  ${shareText(scores.reviewFirstTime)}`,
    `  Merged with no other help:         ${shareText(scores.mergedUntouched)}`,
    `  Stops that needed a person:        ${String(stops)}`,
    `  Median cost of a merged job:       ${cost}`,
    `  Spent on stopped jobs:             ${usd(scores.stoppedUsd)}`,
  ];
}

function agentLines({ agents }: Scores): readonly string[] {
  if (agents.length === 0) return [];
  const rows = agents.map((agent) => [
    `  ${agent.agent}`,
    String(agent.runs),
    String(agent.failed),
    String(agent.hitLimit),
    String(agent.medianTurns),
    usd(agent.costUsd),
  ]);
  const head = ['  Agent', 'runs', 'failed', 'hit a limit', 'median turns', 'cost'];
  return ['', ...table([head, ...rows])];
}

function lensLines({ lenses, unreadRounds }: Scores): readonly string[] {
  if (lenses.length === 0 && unreadRounds === 0) return [];
  const rows = lenses.map((lens) => [
    `  ${lens.lens}`,
    String(lens.reviews),
    String(lens.raised),
    String(lens.refuted),
    String(lens.minors),
  ]);
  const head = ['  Reviewer', 'reviews', 'blockers and majors', 'refuted', 'minors'];
  return [
    '',
    ...(rows.length > 0 ? table([head, ...rows]) : []),
    '  Only reviews still on disk: a repeated round or a new spec replaces the ones before.',
    ...(unreadRounds > 0 ? [`  Rounds left out as unfinished: ${String(unreadRounds)}`] : []),
  ];
}

/** Jobs without a score, by why. */
export interface LeftOut {
  readonly held: number;
  readonly unreadable: number;
}

export const leftText = ({ held, unreadable }: LeftOut): readonly string[] => [
  ...(held > 0 ? [`Left out, held by the integrity check: ${String(held)}`] : []),
  ...(unreadable > 0 ? [`Left out, files that cannot be read: ${String(unreadable)}`] : []),
];

/** The scores as lines for a terminal. */
export function scoresText(scores: Scores, leftOut: LeftOut): readonly string[] {
  const left = leftText(leftOut);
  if (scores.jobs === 0) return ['No jobs to score yet.', ...left];
  return [
    ...jobLines(scores),
    ...agentLines(scores),
    ...lensLines(scores),
    '',
    ...left,
    "Costs are Claude Code's own estimates, not a bill. Small numbers say little.",
    'A run that broke off without a result is in neither the runs nor the costs.',
  ];
}

/** Reads every job's record and changes nothing; a held job's record may be forged. */
export async function jobRecords(
  folder: JobFolder,
  jobs: readonly Job[],
): Promise<{ readonly records: readonly JobRecord[]; readonly left: LeftOut }> {
  const records: JobRecord[] = [];
  let held = 0;
  let unreadable = 0;
  for (const job of jobs) {
    const read = (name: string): Promise<string | undefined> => folder.read(job.id, name);
    try {
      if ((await read(HOLD_FILE)) !== undefined) {
        held += 1;
        continue;
      }
      const runs = runLines((await read(RUNS_FILE)) ?? '');
      records.push({ job, runs, reviews: await reviewTally(read) });
    } catch (error) {
      if (!(error instanceof UnsafePathError)) throw error;
      unreadable += 1;
    }
  }
  return { records, left: { held, unreadable } };
}

/** `scores`: how well the factory works on this project, from the jobs on this machine. */
export async function showScores(
  folder: JobFolder,
  jobs: readonly Job[],
  out: (line: string) => void,
): Promise<void> {
  const { records, left } = await jobRecords(folder, jobs);
  scoresText(scoresOf(records), left).forEach((line) => {
    out(line);
  });
}
