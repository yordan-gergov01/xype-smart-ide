import { IssueSourceError } from '#spine/errors.ts';
import type { IssueRecord, IssueSource } from '#spine/issues.ts';

/** The in-memory `IssueSource`: fixed issues and writers; `broken` fails every call. */
export class MemoryIssueSource implements IssueSource {
  readonly #issues: IssueRecord[];
  readonly #writers: ReadonlySet<string>;
  readonly #broken: boolean;
  /** Calls to `labelled`, so a test can stop a watch after some polls. */
  polls = 0;
  readonly labels: Set<string>;

  constructor(issues: readonly IssueRecord[], writers: readonly string[], broken = false) {
    this.#issues = [...issues];
    this.#writers = new Set(writers);
    this.#broken = broken;
    this.labels = new Set(issues.flatMap((issue) => issue.labels));
  }

  /** A new issue arrives between polls. */
  add(issue: IssueRecord): void {
    this.#issues.push(issue);
  }

  labelled(label: string): Promise<readonly number[]> {
    this.polls += 1;
    return this.#answer(() =>
      this.#issues.filter((i) => i.open && i.labels.includes(label)).map((i) => i.number),
    );
  }

  hasLabel(label: string): Promise<boolean> {
    return this.#answer(() => this.labels.has(label));
  }

  addLabel(label: string): Promise<void> {
    return this.#answer(() => {
      this.labels.add(label);
    });
  }

  get(issue: number): Promise<IssueRecord> {
    return this.#answer(() => {
      const found = this.#issues.find((i) => i.number === issue);
      if (found === undefined) throw new IssueSourceError(`no issue ${String(issue)}`);
      return found;
    });
  }

  canWrite(login: string): Promise<boolean> {
    return this.#answer(() => this.#writers.has(login));
  }

  #answer<T>(value: () => T): Promise<T> {
    if (this.#broken) return Promise.reject(new IssueSourceError('the source is broken'));
    try {
      return Promise.resolve(value());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

/** A labelled, open issue opened by `writer`, for tests. */
export function sampleIssue(number: number, overrides: Partial<IssueRecord> = {}): IssueRecord {
  return {
    number,
    title: `Sample issue ${String(number)}`,
    body: 'Add a greeting.\n',
    url: `https://github.com/sample/repo/issues/${String(number)}`,
    open: true,
    labels: ['factory'],
    author: 'writer',
    ...overrides,
  };
}
