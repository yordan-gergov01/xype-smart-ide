import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { INBOUND, TRIAGE } from 'xype-config';

import { FactoryError, InboundSourceError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import { codeOf, readIfAny, replaceFile } from '#spine/fs-paths.ts';
import { lockState, removeAbandoned, withLock } from '#spine/held-lock.ts';
import type { InboundReport, ReportSource, UnsortedReports } from '#spine/inbound.ts';
import { leaksInJson } from '#spine/leaks.ts';
import { isSortedReport, type SortedReport } from '#spine/sorted-report.ts';
import { NO_TURNS, type Turns } from '#spine/triage-turns.ts';

const TYPED_REF = /^note-[0-9a-f]{8}$/;

/** What a file holds; undefined when it is no JSON. */
function jsonOf(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** What a person typed or pasted: the same way in as every other source. */
class TypedReports implements ReportSource {
  readonly name = TRIAGE.typedSource;
  readonly #dir: string;

  constructor(dir: string) {
    this.#dir = dir;
  }

  async unsorted(): Promise<UnsortedReports> {
    const names = await readdir(this.#dir).catch((error: unknown) => {
      if (codeOf(error) === 'ENOENT') return [];
      throw error;
    });
    const refs = names.map((name) => name.replace(/\.json$/, '')).filter((n) => TYPED_REF.test(n));
    // Nobody edits one later: it is always the same.
    return { reports: refs.sort().map((ref) => ({ ref, changed: 'typed' })), complete: true };
  }

  async read(ref: string): Promise<InboundReport> {
    const raw = TYPED_REF.test(ref) ? await readIfAny(join(this.#dir, `${ref}.json`)) : undefined;
    const value = raw === undefined ? undefined : jsonOf(raw);
    if (!isRecord(value) || typeof value.title !== 'string' || typeof value.body !== 'string') {
      throw new InboundSourceError(`no report ${ref} was typed here`);
    }
    const { title, body } = value;
    return { ref, title, body, url: '', open: true, labels: [], author: '' };
  }
}

/** What the triage left behind. */
export interface KeptReports {
  readonly reports: readonly SortedReport[];
  readonly turns: Turns;
}

const countsOf = (value: unknown): ReadonlyMap<string, number> =>
  new Map(
    Object.entries(isRecord(value) ? value : {}).flatMap(([key, times]) =>
      typeof times === 'number' && Number.isSafeInteger(times) && times > 0
        ? [[key, times] as const]
        : [],
    ),
  );

const UNREADABLE = 'the sorted reports cannot be read; delete them and run triage again: ';

/**
 * The reports of one project on this machine, under the person's XYPE folder: what people typed,
 * and what the triage made of all of them. Nothing of it goes into the project or to the hub.
 */
export class ReportStore {
  readonly #dir: string;
  readonly #sorted: string;
  readonly #typed: string;
  readonly typed: ReportSource;

  /** `key` names the project, as `Worktrees` does. */
  constructor(xypeHome: string, key: string) {
    this.#dir = join(xypeHome, 'triage', key);
    this.#sorted = join(this.#dir, 'sorted.json');
    this.#typed = join(this.#dir, 'typed');
    this.typed = new TypedReports(this.#typed);
  }

  /** Keeps a report; its first line is its title. Returns its ref. */
  async add(words: string): Promise<string> {
    const body = words.trim();
    if (body === '') throw new FactoryError('the report is empty');
    if (body.length > INBOUND.maxBody) throw new FactoryError('the report is too long');
    const leaks = leaksInJson(body);
    if (leaks.length > 0) {
      throw new FactoryError(`the text holds ${leaks.join(', ')}: take it out first`);
    }
    const title = (body.split(/\r?\n/, 1)[0] ?? '').slice(0, INBOUND.maxTitle);
    const ref = `note-${randomBytes(4).toString('hex')}`;
    await mkdir(this.#typed, { recursive: true });
    await replaceFile(join(this.#typed, `${ref}.json`), `${JSON.stringify({ title, body })}\n`);
    return ref;
  }

  /** Deletes a typed report and what was made of it; false when there is none. */
  async drop(ref: string): Promise<boolean> {
    if (!TYPED_REF.test(ref)) return false;
    return this.locked(async () => {
      const file = join(this.#typed, `${ref}.json`);
      if ((await readIfAny(file)) === undefined) return false;
      await rm(file, { force: true });
      const { reports, turns } = await this.read();
      await this.keep({ reports: reports.filter((report) => report.ref !== ref), turns });
      return true;
    });
  }

  async sorted(): Promise<readonly SortedReport[]> {
    return (await this.read()).reports;
  }

  /** What a person typed and the triage has not sorted: it must not be out of sight. */
  async notSorted(): Promise<readonly { readonly ref: string; readonly title: string }[]> {
    const signal = new AbortController().signal;
    const done = new Set((await this.sorted()).map(({ ref }) => ref));
    const { reports } = await this.typed.unsorted(signal);
    const waiting = reports.filter(({ ref }) => !done.has(ref));
    return Promise.all(
      waiting.map(async ({ ref }) => {
        try {
          return { ref, title: (await this.typed.read(ref, signal)).title };
        } catch (error) {
          if (!(error instanceof InboundSourceError)) throw error;
          return { ref, title: `${ref} cannot be read` };
        }
      }),
    );
  }

  async read(): Promise<KeptReports> {
    const raw = await readIfAny(this.#sorted);
    if (raw === undefined) return { reports: [], turns: NO_TURNS };
    const value = jsonOf(raw);
    if (isRecord(value) && value.version === 1 && Array.isArray(value.reports)) {
      const reports: readonly unknown[] = value.reports;
      const order = Array.isArray(value.order)
        ? value.order.filter((key) => typeof key === 'string')
        : [];
      const turns = { order, failed: countsOf(value.failed) };
      if (reports.every(isSortedReport)) return { reports, turns };
    }
    throw new FactoryError(`${UNREADABLE}${this.#sorted}`);
  }

  async keep({ reports, turns }: KeptReports): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    const { order, failed } = turns;
    const value = { version: 1, reports, order, failed: Object.fromEntries(failed) };
    await replaceFile(this.#sorted, `${JSON.stringify(value, null, 1)}\n`);
  }

  /** One command at a time sorts a project's reports. */
  async locked<T>(work: () => Promise<T>): Promise<T> {
    await mkdir(this.#dir, { recursive: true });
    const lock = join(this.#dir, 'lock');
    const state = await lockState(lock);
    if (state.kind === 'abandoned') await removeAbandoned(lock, state.text);
    const taken = (): Promise<Error> =>
      Promise.resolve(new FactoryError('another command is at the reports of this project'));
    return withLock(lock, taken, work);
  }
}
