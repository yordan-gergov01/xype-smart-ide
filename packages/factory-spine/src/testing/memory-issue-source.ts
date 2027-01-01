import { InboundSourceError } from '#spine/errors.ts';
import type { InboundEvent, InboundReport, UnsortedReports } from '#spine/inbound.ts';
import type { IssueSource } from '#spine/issues.ts';

const LABEL = 'factory';

/** The in-memory `IssueSource`: fixed reports and writers; `broken` fails every call. */
export class MemoryIssueSource implements IssueSource {
  readonly name: string;
  readonly #issues: InboundReport[];
  readonly #writers: ReadonlySet<string>;
  readonly #broken: boolean;
  /** Calls to `waiting`, so a test can stop a watch after some polls. */
  polls = 0;
  readonly labels: Set<string>;

  constructor(
    issues: readonly InboundReport[],
    writers: readonly string[],
    broken = false,
    name = 'github',
  ) {
    this.name = name;
    this.#issues = [...issues];
    this.#writers = new Set(writers);
    this.#broken = broken;
    this.labels = new Set(issues.flatMap((issue) => issue.labels));
  }

  /** A new issue arrives between polls. */
  add(issue: InboundReport): void {
    this.#issues.push(issue);
  }

  waiting(): Promise<readonly InboundEvent[]> {
    this.polls += 1;
    return this.#answer(() =>
      this.#issues
        .filter((i) => i.open && i.labels.includes(LABEL))
        .map(({ ref }) => ({ source: this.name, ref })),
    );
  }

  /** Changes that a test notes by hand; else every issue was changed once. */
  readonly changed = new Map<string, string>();

  /** Refs it tells of and cannot read. */
  readonly unreadable = new Set<string>();
  /** How many it tells of at once. */
  page = Number.POSITIVE_INFINITY;

  unsorted(): Promise<UnsortedReports> {
    return this.#answer(() => {
      const all = this.#issues
        .filter((i) => i.open && !i.labels.includes(LABEL))
        .map(({ ref }) => ({ ref, changed: this.changed.get(ref) ?? 'once' }));
      return { reports: all.slice(0, this.page), complete: all.length <= this.page };
    });
  }

  hasLabel(label: string): Promise<boolean> {
    return this.#answer(() => this.labels.has(label));
  }

  addLabel(label: string): Promise<void> {
    return this.#answer(() => {
      this.labels.add(label);
    });
  }

  read(ref: string): Promise<InboundReport> {
    return this.#answer(() => {
      const found = this.#issues.find((i) => i.ref === ref && !this.unreadable.has(ref));
      if (found === undefined) throw new InboundSourceError(`no issue ${ref}`);
      return found;
    });
  }

  mayStart(login: string): Promise<boolean> {
    return this.#answer(() => this.#writers.has(login));
  }

  #answer<T>(value: () => T): Promise<T> {
    if (this.#broken) return Promise.reject(new InboundSourceError('the source is broken'));
    try {
      return Promise.resolve(value());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

/** A labelled, open issue opened by `writer`, for tests. */
export function sampleIssue(
  id: number | string,
  overrides: Partial<InboundReport> = {},
): InboundReport {
  const ref = String(id);
  return {
    ref,
    title: `Sample issue ${ref}`,
    body: 'Add a greeting.\n',
    url: `https://github.com/sample/repo/issues/${ref}`,
    open: true,
    labels: [LABEL],
    author: 'writer',
    ...overrides,
  };
}
