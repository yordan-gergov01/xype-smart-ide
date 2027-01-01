import { JIRA, JOBS, TRIAGE } from 'xype-config';

import { jiraTickets, projectJira } from '#spine/cli-jira.ts';
import type { FactoryCommand } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { eventKey, isRef, type InboundReport, type ReportSource } from '#spine/inbound.ts';
import type { Job } from '#spine/job.ts';
import { leaksInJson } from '#spine/leaks.ts';
import { ofKind } from '#spine/proposal-host.ts';
import type { ReportStore } from '#spine/report-store.ts';
import type { SortedReport } from '#spine/sorted-report.ts';
import {
  failuresOf,
  settled,
  sizeAfter,
  toBack,
  turnsNow,
  type Turns,
} from '#spine/triage-turns.ts';
import { unread, type ReadReport } from '#spine/triage.ts';

/** A report that waits at a source and was not sorted as it is now. */
interface Waiting {
  readonly source: ReportSource;
  readonly key: string;
  readonly ref: string;
  readonly changed: string;
}

export interface Queue {
  /** In the order of their turns. */
  readonly waiting: readonly Waiting[];
  /** Sorted before and, as far as one can tell, still open; some of them are outdated. */
  readonly kept: readonly SortedReport[];
  readonly turns: Turns;
  /** The sources that did not answer. */
  readonly silent: readonly string[];
}

interface Listing {
  /** Undefined where the project has no such source. */
  readonly source: ReportSource | undefined;
  readonly there: ReadonlyMap<string, Waiting>;
  readonly complete: boolean;
}

/** Nothing else can be done about an error of a source than to say it and go on. */
function unlessSourceFailed(error: unknown, signal: AbortSignal): string {
  if (!(error instanceof FactoryError) || signal.aborted) throw error;
  return error.message;
}

/** What one source tells; undefined when it cannot, which the person hears. */
async function listed(
  name: string,
  open: () => Promise<ReportSource | undefined>,
  { wiring, out }: FactoryCommand,
): Promise<Listing | undefined> {
  try {
    const source = await open();
    if (source === undefined) return { source, there: new Map(), complete: true };
    const { reports, complete } = await source.unsorted(wiring.signal);
    const there = reports
      .filter(({ ref }) => isRef(ref))
      .map(({ ref, changed }) => ({ source, key: eventKey({ source: name, ref }), ref, changed }));
    return { source, there: new Map(there.map((one) => [one.key, one])), complete };
  } catch (error) {
    out(`${name}: not looked at: ${unlessSourceFailed(error, wiring.signal)}`);
    return undefined;
  }
}

/** GitHub's open issues without the label, but for the retro's: those are about the factory. */
async function githubReports({ wiring, root }: FactoryCommand): Promise<ReportSource> {
  const source = await wiring.issues(root);
  return {
    name: source.name,
    read: (ref, signal) => source.read(ref, signal),
    unsorted: async (signal) => {
      // By the account that opened them: a mark in a text can be copied by anybody.
      const own = ofKind(await (await wiring.proposals(root)).known(signal), 'retro');
      const numbers = new Set(own.map(({ number }) => String(number)));
      const { reports, complete } = await source.unsorted(signal);
      return { reports: reports.filter(({ ref }) => !numbers.has(ref)), complete };
    },
  };
}

/** Open, outside the factory, and still under this name: a tracker can move a ticket. */
const stillWaits = ({ open, labels, ...report }: InboundReport, ref: string): boolean =>
  open && report.ref === ref && !labels.includes(JOBS.label);

/**
 * What is left of the reports sorted before. A list that was cut says nothing about what is not
 * on it, so some of those are asked about one by one; each time others, as they move to the front.
 */
async function stillThere(
  mine: readonly SortedReport[],
  { source, there, complete }: Listing,
  signal: AbortSignal,
): Promise<readonly SortedReport[]> {
  const found = mine.filter(({ key }) => there.has(key));
  if (complete || source === undefined) return found;
  const missing = mine.filter(({ key }) => !there.has(key));
  const open: SortedReport[] = [];
  for (const report of missing.slice(-TRIAGE.maxChecked)) {
    try {
      if (stillWaits(await source.read(report.ref, signal), report.ref)) open.push(report);
    } catch (error) {
      unlessSourceFailed(error, signal);
      open.push(report);
    }
  }
  return [...open, ...found, ...missing.slice(0, -TRIAGE.maxChecked)];
}

/**
 * Duplicates of something that left, changed or is a duplicate itself need another look: what
 * they repeat may now say something else. One whose original became a job repeats that job.
 */
function withOrphans(kept: readonly SortedReport[], jobs: readonly Job[]): readonly SortedReport[] {
  const originals = kept.filter(standsForItself).map(({ key }) => key);
  const stands = new Set([...jobs.map(({ id }) => id), ...originals]);
  const jobOf = new Map(jobs.map(({ id, issue }) => [String(issue), id]));
  return kept.map((report) => {
    const { duplicateOf } = report;
    if (duplicateOf === undefined || stands.has(duplicateOf)) return report;
    const job = jobOf.get(duplicateOf.slice(duplicateOf.indexOf('/') + 1));
    return job === undefined ? { ...report, outdated: true } : { ...report, duplicateOf: job };
  });
}

/** Another report can be called a duplicate of this one. */
export const standsForItself = (report: SortedReport): boolean =>
  report.duplicateOf === undefined && report.outdated !== true && report.withheld !== true;

/** What waits at every source, and what is left of the list. */
export async function gather(command: FactoryCommand, store: ReportStore): Promise<Queue> {
  const { signal } = command.wiring;
  const jira = async (): Promise<ReportSource | undefined> =>
    (await projectJira(command.root)) === undefined ? undefined : jiraTickets(command);
  const before = await store.read();
  const jobs = await command.spine.list();
  const taken = new Set(jobs.map(({ issue }) => String(issue)));
  const left: SortedReport[] = [];
  const reached: Listing[] = [];
  const silent: string[] = [];
  const sources = [
    [store.typed.name, () => Promise.resolve(store.typed)],
    ['github', () => githubReports(command)],
    [JIRA.source, jira],
  ] as const;
  for (const [name, open] of sources) {
    const mine = before.reports.filter(({ source, ref }) => source === name && !taken.has(ref));
    const now = await listed(name, open, command);
    if (now === undefined) {
      silent.push(name);
      left.push(...mine);
      continue;
    }
    reached.push(now);
    for (const report of await stillThere(mine, now, signal)) {
      const changed = now.there.get(report.key)?.changed ?? report.changed;
      left.push(changed === report.changed ? report : { ...report, outdated: true });
    }
  }
  const kept = withOrphans(left, jobs);
  const perSource = reached.map((listing) => [
    ...waitingOf(listing, kept, taken),
    ...pushedOff(listing, before.turns, { kept, taken }),
  ]);
  const byKey = new Map(perSource.flat().map((one) => [one.key, one]));
  const keys = perSource.map((list) => list.map(({ key }) => key));
  const held = before.turns.order.filter((key) =>
    silent.some((name) => key.startsWith(`${name}/`)),
  );
  const turns = turnsNow(before.turns, keys, { held, listed: kept.map(({ key }) => key) });
  const waiting = turns.order.flatMap((key) => byKey.get(key) ?? []);
  return { waiting, kept, turns, silent };
}

/**
 * What had a place and is not on a list that was cut: reading it tells whether it still waits.
 * When it was changed is not known, so a list that names it later has it read once more.
 */
function pushedOff(
  { source, there, complete }: Listing,
  { order }: Turns,
  { kept, taken }: { readonly kept: readonly SortedReport[]; readonly taken: ReadonlySet<string> },
): readonly Waiting[] {
  if (source === undefined || complete) return [];
  const known = new Set([...there.keys(), ...kept.map(({ key }) => key)]);
  return order
    .filter((key) => key.startsWith(`${source.name}/`) && !known.has(key))
    .map((key) => ({ source, key, ref: key.slice(source.name.length + 1), changed: '' }))
    .filter(({ ref }) => isRef(ref) && !taken.has(ref));
}

function waitingOf(
  { source, there }: Listing,
  kept: readonly SortedReport[],
  taken: ReadonlySet<string>,
): readonly Waiting[] {
  if (source === undefined) return [];
  const current = new Set(kept.filter((one) => one.outdated !== true).map(({ key }) => key));
  const beyond = kept.filter(
    (one) => one.source === source.name && one.outdated === true && !there.has(one.key),
  );
  return [
    ...[...there.values()].filter(({ key, ref }) => !current.has(key) && !taken.has(ref)),
    ...beyond.map(({ key, ref, changed }) => ({ source, key, ref, changed })),
  ];
}

export interface Batch {
  readonly reports: readonly ReadReport[];
  /** Entries for what the agent does not get. */
  readonly fresh: readonly SortedReport[];
  /** How many of them only a person can read. */
  readonly forYou: number;
  /** Closed or let in since the source told of them. */
  readonly gone: ReadonlySet<string>;
  readonly turns: Turns;
  /** How many wait for another look. */
  readonly left: number;
}

/**
 * Reads the next reports now, before any agent runs: a sign-in is needed for some. The first one
 * that can be read says how many go with it, all of which failed as often.
 */
export async function nextBatch(
  { waiting, kept, turns }: Queue,
  most: number,
  { wiring, out }: FactoryCommand,
): Promise<Batch> {
  const reports: ReadReport[] = [];
  const withheld: SortedReport[] = [];
  const gone: string[] = [];
  const unreadable: Waiting[] = [];
  let failures: number | undefined;
  for (const one of waiting) {
    const { source, key, ref, changed } = one;
    const times = failuresOf(turns, key);
    if (failures !== undefined && reports.length === sizeAfter(failures, most)) break;
    if (unreadable.length === TRIAGE.maxUnreadable) break;
    if (failures !== undefined && times !== failures) continue;
    try {
      const report = await source.read(ref, wiring.signal);
      const read = { key, source: source.name, changed, report };
      const leaks = leaksInJson(JSON.stringify(report)).join(', ');
      if (!stillWaits(report, ref)) gone.push(key);
      else if (leaks === '') {
        failures = times;
        reports.push(read);
      } else {
        withheld.push(unread(read, `It holds ${leaks}, which must be revoked.`));
        out(`${key}: not given to the agent, since it holds ${leaks}. Look yourself.`);
      }
    } catch (error) {
      out(`${key}: could not be read: ${unlessSourceFailed(error, wiring.signal)}`);
      unreadable.push(one);
    }
  }
  const listed = new Set(kept.map(({ key }) => key));
  const done = [...withheld.map(({ key }) => key), ...gone];
  return {
    reports,
    fresh: [...withheld, ...unreadable.filter(({ key }) => !listed.has(key)).map(notRead)],
    forYou: withheld.length,
    gone: new Set(gone),
    turns: toBack(
      settled(turns, done, { forgiven: true }),
      unreadable.map(({ key }) => key),
    ),
    left: waiting.length - done.length - reports.length,
  };
}

/** Stands in the list so that nobody misses it, and is tried again. */
function notRead({ source, key, ref, changed }: Waiting): SortedReport {
  const report = { ref, title: key, body: '', url: '', open: true, labels: [], author: '' };
  const why = 'It could not be read at its source; the next triage tries again.';
  return { ...unread({ key, source: source.name, changed, report }, why), outdated: true };
}
