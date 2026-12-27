import { createHash } from 'node:crypto';

import { AGENT_NAMES } from 'factory-pack';

import { fail, parsed, record, text } from '#spine/browser-checks.ts';
import { markOf } from '#spine/proposal-host.ts';
import { hidden, publishable, type Hidden, type Publishable } from '#spine/proposals.ts';
import { actsOnHost, quoted } from '#spine/public-text.ts';
import { MIN_JOBS, SIGNAL_NAMES, SIGNALS, type Signal, type SignalJobs } from '#spine/signals.ts';

/** The project's own settings of the factory; the pack is the same for every project. */
export const OVERLAY_FILES: readonly string[] = [
  'config.json',
  'risk.json',
  'checks.sh',
  'deep-checks.sh',
  ...AGENT_NAMES.map((name) => `agents/${name}.md`),
];

/** One change to the factory that the agent proposes, with the jobs that call for it. */
export interface RetroProposal {
  readonly title: string;
  readonly signal: Signal;
  readonly jobs: readonly string[];
  /** A file below `.factory/`. */
  readonly file: string;
  readonly problem: string;
  readonly change: string;
}

const MAX_PROPOSALS = 10;
const MAX_TITLE = 100;
const MAX_PROBLEM = 800;
const MAX_CHANGE = 1500;

function named<T extends string>(values: readonly T[], value: unknown, what: string): T {
  return values.find((known) => known === value) ?? fail(`needs a known ${what}`);
}

function proposalFrom(value: unknown, index: number): RetroProposal {
  const what = `proposal ${String(index + 1)}`;
  const keys = ['title', 'signal', 'jobs', 'file', 'problem', 'change'];
  const { title, signal, jobs, file, problem, change } = record(value, keys, what);
  const name = text(title, `the title of ${what}`, MAX_TITLE);
  // It becomes a public title, outside any code block.
  if (actsOnHost(name)) {
    fail(`has a mention, an issue number, a link, a whole path or a mark in the title of ${what}`);
  }
  if (!Array.isArray(jobs)) fail(`needs the list "jobs" in ${what}`);
  return {
    title: name,
    signal: named(SIGNAL_NAMES, signal, `signal in ${what}`),
    jobs: [...new Set(jobs.map((job) => text(job, `"jobs" of ${what}`, 20)))],
    file: named(OVERLAY_FILES, file, `file below .factory/ in ${what}`),
    problem: text(problem, `"problem" of ${what}`, MAX_PROBLEM),
    change: text(change, `"change" of ${what}`, MAX_CHANGE),
  };
}

/** Reads the retro's document; an empty list means that nothing is worth a change. */
export function parseRetroDoc(document: string): readonly RetroProposal[] {
  const { proposals } = parsed(document, ['proposals']);
  if (!Array.isArray(proposals)) fail('needs the list "proposals"');
  if (proposals.length > MAX_PROPOSALS) fail(`has more than ${String(MAX_PROPOSALS)} proposals`);
  return proposals.map(proposalFrom);
}

/**
 * What makes two proposals the same: the signal and the file. Never the agent's words, which
 * change every time, so an issue the person closed is not opened again in other words.
 */
export const retroFingerprint = (signal: Signal, file: string): string =>
  createHash('sha256').update(`${signal}\n${file}`, 'utf8').digest('hex').slice(0, 16);

/** The signals and files that a person has decided on, or still has to. */
export function settledPairs(
  signals: SignalJobs,
  known: ReadonlySet<string>,
): readonly { readonly signal: Signal; readonly file: string }[] {
  return [...signals.keys()].flatMap((signal) =>
    OVERLAY_FILES.filter((file) => known.has(retroFingerprint(signal, file))).map((file) => ({
      signal,
      file,
    })),
  );
}

/** Why the records do not carry the proposal; undefined when they do. */
export function unsupported(
  { signal, jobs }: RetroProposal,
  signals: SignalJobs,
): string | undefined {
  const shown = signals.get(signal) ?? [];
  if (jobs.length < MIN_JOBS) return `it names fewer than ${String(MIN_JOBS)} jobs`;
  if (!jobs.every((job) => shown.includes(job))) return 'a job it names does not show the signal';
  return undefined;
}

/**
 * The issue for a proposal, or the kinds of sign-in values that keep it from being published.
 * The numbers are the spine's; the agent's text stands in code blocks.
 */
export function retroDraft(
  proposal: RetroProposal,
  counts: { readonly signals: SignalJobs; readonly jobs: number },
  hide: Hidden,
): Publishable {
  const { signal, jobs, file, problem, change } = proposal;
  const block = (words: string): string => quoted(hidden(words, hide), MAX_CHANGE * 2, 'retro');
  const shown = String((counts.signals.get(signal) ?? []).length);
  const body = [
    "The XYPE retro proposes a change to this project's factory, from the records of its own jobs.",
    `**What was counted**\n\nIn ${shown} of the last ${String(counts.jobs)} jobs ` +
      `${SIGNALS[signal]}. The proposal rests on: ${jobs.join(', ')}.`,
    `**Problem, as an agent reads it**\n\n${block(problem)}`,
    `**Proposed change to \`.factory/${file}\`**\n\n${block(change)}`,
    'A person decides and changes the file by hand: no agent may write there, so the label ' +
      '`factory` does not help. An agent wrote this from job files, so read every word before ' +
      'you copy it: the checks run with your rights and the notes instruct agents. Say no to a change that only makes a number better by checking ' +
      'less. Close the issue either way; this signal and file are not proposed again while its ' +
      'last line stands.',
    markOf('retro', retroFingerprint(signal, file)),
  ].join('\n\n');
  return publishable(proposal, { title: `Retro: ${hidden(proposal.title, hide)}`, body });
}
