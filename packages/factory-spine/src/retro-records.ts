import { REVIEW_LENSES } from 'factory-pack';

import { UnsafePathError } from '#spine/errors.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import { MAX_REVIEW_ROUNDS } from '#spine/job.ts';
import { leaksInJson } from '#spine/leaks.ts';
import { marked } from '#spine/lone-agent.ts';
import { OWNER_NOTES } from '#spine/owner-decisions.ts';
import { printable } from '#spine/printable.ts';
import { REFUTE } from '#spine/review-steps.ts';
import type { JobRecord } from '#spine/scores.ts';
import type { SignalJobs } from '#spine/signals.ts';
import { FAILED_CHECKS } from '#spine/stage-steps.ts';
import { REPORT_FILE } from '#spine/verify-report.ts';

const MAX_FILE_CHARS = 8000;

const ROUNDS = Array.from({ length: MAX_REVIEW_ROUNDS }, (_, i) => `round-${String(i + 1)}`);
/** The reason a check failed and the newest note stand at the end. */
const END_COUNTS: ReadonlySet<string> = new Set([FAILED_CHECKS, OWNER_NOTES]);
/** What says why a job had trouble; never its diff, spec or issue as such. */
const FILES: readonly string[] = [
  OWNER_NOTES,
  FAILED_CHECKS,
  ...ROUNDS.flatMap((round) =>
    [...REVIEW_LENSES.map((lens) => `review-${lens}.md`), REFUTE].map((name) => `${round}/${name}`),
  ),
  REPORT_FILE,
];

/** A text for the agent: cut, and withheld when it holds a value shaped like a sign-in. */
export function readable(text: string, end = false): string {
  const leaks = leaksInJson(text);
  if (leaks.length > 0) return `Withheld: it holds ${leaks.join(', ')}.`;
  const shown = printable(text);
  if (shown.length <= MAX_FILE_CHARS) return shown;
  const cut = `(cut here: ${String(shown.length - MAX_FILE_CHARS)} more characters are not shown)`;
  return end
    ? `${cut}\n${shown.slice(-MAX_FILE_CHARS)}`
    : `${shown.slice(0, MAX_FILE_CHARS)}\n${cut}`;
}

async function fileText(folder: JobFolder, id: string, name: string): Promise<string> {
  try {
    const text = (await folder.read(id, name)) ?? '';
    return text.trim() === '' ? '' : readable(text, END_COUNTS.has(name));
  } catch (error) {
    if (!(error instanceof UnsafePathError)) throw error;
    return 'Withheld: the file cannot be read.';
  }
}

/** One job as the agent reads it: what happened, and what was written about its trouble. */
async function recordText(
  folder: JobFolder,
  { job, runs }: JobRecord,
  signals: readonly string[],
): Promise<string> {
  const files: string[] = [];
  for (const name of FILES) {
    const text = await fileText(folder, job.id, name);
    if (text !== '') files.push(`## ${name}`, '', ...marked('FILE', text), '');
  }
  return [
    `# ${job.id}`,
    '',
    `Now: ${job.stage}, ${job.status}. Signals: ${signals.join(', ')}.`,
    '',
    '## History',
    '',
    ...job.history.map(({ event, actor, from, to }) => `- ${from} -> ${to}: ${event} (${actor})`),
    '',
    '## Agent runs',
    '',
    ...runs.map(
      ({ agent, subtype, turns, costUsd }) =>
        `- ${agent}: ${subtype}, ${String(turns)} turns, $${costUsd.toFixed(2)}`,
    ),
    '',
    ...files,
  ].join('\n');
}

/** `jobs/<id>.md` for every job that shows one of the signals. */
export async function jobInputs(
  folder: JobFolder,
  records: readonly JobRecord[],
  signals: SignalJobs,
): Promise<Readonly<Record<string, string>>> {
  const inputs: Record<string, string> = {};
  for (const record of records) {
    const { id } = record.job;
    const own = [...signals].filter(([, jobs]) => jobs.includes(id)).map(([signal]) => signal);
    if (own.length > 0) inputs[`jobs/${id}.md`] = await recordText(folder, record, own);
  }
  return inputs;
}
