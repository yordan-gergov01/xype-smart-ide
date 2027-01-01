import { InboundSourceError } from '#spine/errors.ts';

/**
 * Something waits at a source. It only points there: titles, texts and names stay at the
 * source until the spine reads them, so an event can travel through the metadata-only hub.
 */
export interface InboundEvent {
  /** The source's name, such as `github`. */
  readonly source: string;
  /** What it is about, in the source's own words: `74`, `ABC-12`. */
  readonly ref: string;
}

/** What somebody said about it later. */
export interface Remark {
  /** The day, `2027-01-01`. */
  readonly on: string;
  readonly text: string;
}

/** What a source says about a ref: data from outside, before anything is decided. */
export interface InboundReport {
  readonly ref: string;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly open: boolean;
  readonly labels: readonly string[];
  /** The account that wrote it, in the source's own words. */
  readonly author: string;
  /** Such as `Bug`, and how urgent it is, where a source knows these. */
  readonly type?: string;
  readonly priority?: string;
  /** Comments of people, the oldest first; only the newest that fit. */
  readonly remarks?: readonly Remark[];
  /** How many more there are. */
  readonly remarksLeft?: number;
  /** The names of files that hang on it. */
  readonly attachments?: readonly string[];
  /** The ref of the one it was marked to be a duplicate of. */
  readonly duplicateOf?: string;
}

/**
 * The contract of every source. An adapter only tells what is there; it knows no agent and
 * starts nothing. Every method fails with InboundSourceError when the source cannot answer.
 */
export interface InboundSource {
  readonly name: string;
  /** What waits for the factory now, in the order to take it; a limited number of events. */
  waiting(signal: AbortSignal): Promise<readonly InboundEvent[]>;
  /** The report behind a ref; InboundSourceError when there is none. */
  read(ref: string, signal: AbortSignal): Promise<InboundReport>;
  /**
   * The author may start work here, and so may everyone else who can change the report.
   * A source that cannot vouch for both always answers no, so what it tells never becomes
   * a job by itself.
   */
  mayStart(author: string, signal: AbortSignal): Promise<boolean>;
}

/** A report nobody has let into the factory; only a pointer, like an event. */
export interface UnsortedReport {
  readonly ref: string;
  /** When it was last changed, in the source's own words: another text, another state. */
  readonly changed: string;
}

export interface UnsortedReports {
  readonly reports: readonly UnsortedReport[];
  /** What is not among them is closed or in the factory; false when the list was cut. */
  readonly complete: boolean;
}

/** Where people and tools report things. The triage reads them; nothing starts from one. */
export interface ReportSource extends Pick<InboundSource, 'name' | 'read'> {
  /** What is open and not in the factory, those changed last first, `TRIAGE.maxListed` at most. */
  unsorted(signal: AbortSignal): Promise<UnsortedReports>;
}

/** A ticket a person can choose to start a job from. */
export interface WaitingTicket {
  readonly ref: string;
  readonly title: string;
  readonly priority?: string;
}

/** A tracker whose tickets a person picks and reads before a job starts from one. */
export interface TicketSource extends InboundSource, ReportSource {
  /** What `waiting` tells of, with what a person needs to choose. */
  tickets(signal: AbortSignal): Promise<readonly WaitingTicket[]>;
  /**
   * Fails, and says why, when this account cannot read here; else whether its sign-in can do
   * no more than it was made for.
   */
  check(signal: AbortSignal): Promise<{ readonly limited: boolean }>;
}

const SOURCE = /^[a-z][a-z0-9-]{0,31}$/;
/** Safe to print, to compare and to put in one line; no path and no spaces. */
const REF = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Whether a ref has the form every source must keep to. */
export function isRef(ref: string): boolean {
  return REF.test(ref);
}

/** One text per thing at a source: two events with the same key are about the same thing. */
export function eventKey({ source, ref }: InboundEvent): string {
  return `${source}/${ref}`;
}

/** What waits at a source, checked: only its own, well-formed refs, each once. */
export async function waitingAt(
  source: InboundSource,
  signal: AbortSignal,
): Promise<readonly InboundEvent[]> {
  const found = new Map<string, InboundEvent>();
  for (const event of await source.waiting(signal)) {
    if (!SOURCE.test(event.source) || event.source !== source.name || !isRef(event.ref)) {
      throw new InboundSourceError(`${source.name} told of something in an unknown form`);
    }
    // Copied, so nothing else an adapter put there travels on.
    found.set(eventKey(event), { source: event.source, ref: event.ref });
  }
  return [...found.values()];
}
