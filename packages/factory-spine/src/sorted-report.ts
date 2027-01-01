import { isRecord } from '#spine/fields.ts';
import { isRef } from '#spine/inbound.ts';
import { FAULTS, REPORT_KINDS, VERDICTS, type TriageAnswer } from '#spine/triage-docs.ts';

const SECURITY = ['agent', 'words', 'before'] as const;

/** A report after the triage: what the agent said of it, and where it came from. */
export interface SortedReport extends Omit<TriageAnswer, 'id' | 'security'> {
  /** As `eventKey` writes it: `github/12`. */
  readonly key: string;
  readonly source: string;
  readonly ref: string;
  /** Undefined for a report somebody typed here. */
  readonly url?: string;
  /** When it was last changed at its source: the same again, and it is not read again. */
  readonly changed: string;
  /**
   * Who says that it touches security: the agent, words of the report itself, or one of them
   * before the report was changed.
   */
  readonly security?: (typeof SECURITY)[number];
  /** What stands here may no longer be true: it, or what it repeats, was changed or is gone. */
  readonly outdated?: true;
  /** No agent has judged it; `why` says the reason. */
  readonly withheld?: true;
}

const TEXTS = ['key', 'source', 'ref', 'changed', 'title', 'problem', 'why'] as const;

const areTexts = (value: unknown): boolean =>
  Array.isArray(value) && value.every((one) => typeof one === 'string');
const oneOrNone = (values: readonly unknown[], value: unknown): boolean =>
  value === undefined || values.includes(value);

/** What a file on disk holds, before its link is opened or its words are shown. */
export function isSortedReport(value: unknown): value is SortedReport {
  if (!isRecord(value)) return false;
  const { ref, url, duplicateOf } = value;
  return [
    TEXTS.every((name) => typeof value[name] === 'string'),
    typeof ref === 'string' && isRef(ref),
    url === undefined || (typeof url === 'string' && url.startsWith('https://')),
    duplicateOf === undefined || typeof duplicateOf === 'string',
    REPORT_KINDS.some((kind) => kind === value.kind),
    VERDICTS.some((verdict) => verdict === value.verdict),
    oneOrNone(FAULTS, value.fault),
    oneOrNone(SECURITY, value.security),
    oneOrNone([true], value.outdated),
    oneOrNone([true], value.withheld),
    areTexts(value.areas),
    areTexts(value.questions),
  ].every(Boolean);
}

/**
 * The list with new entries in place of the old ones. A mark for security stays: whoever can
 * change a report could otherwise wash it off.
 */
export function replaced(
  before: readonly SortedReport[],
  fresh: readonly SortedReport[],
): readonly SortedReport[] {
  const old = new Map(before.map((report) => [report.key, report]));
  const now = new Set(fresh.map(({ key }) => key));
  return [
    ...fresh.map((report) =>
      report.security === undefined && old.get(report.key)?.security !== undefined
        ? { ...report, security: 'before' as const }
        : report,
    ),
    ...before.filter(({ key }) => !now.has(key)),
  ];
}
