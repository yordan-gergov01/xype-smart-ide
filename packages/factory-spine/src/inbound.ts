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
}

/**
 * The contract of every source. An adapter only tells what is there; it knows no agent and
 * starts nothing. Every method fails with InboundSourceError when the source cannot answer.
 */
export interface InboundSource {
  readonly name: string;
  /** What waits for the factory now; a limited number of events, in any order. */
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

/** What waits at a source, checked: only its own, well-formed refs, each once and in order. */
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
  return [...found.values()].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }));
}
