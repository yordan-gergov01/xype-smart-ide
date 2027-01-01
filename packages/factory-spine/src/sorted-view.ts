import type { SortedReport } from '#spine/sorted-report.ts';

// What a person reads of a sorted report, in the terminal and in the IDE.

const VERDICT: Readonly<Record<SortedReport['verdict'], string>> = {
  real: 'looks real',
  doubtful: 'not clear',
  'not-real': 'looks wrong',
};
const KIND: Readonly<Record<SortedReport['kind'], string>> = {
  bug: 'bug',
  wish: 'wish',
  question: 'question',
  other: 'something else',
};
const FAULT: Readonly<Record<NonNullable<SortedReport['fault']>, string>> = {
  crash: 'it crashes',
  'wrong-result': 'wrong result',
  data: 'lost or damaged data',
  access: 'who may do or see what',
  slow: 'slow',
  display: 'how it looks',
  other: 'other',
};

/** `bug, wrong result`. */
export const kindText = ({ kind, fault }: SortedReport): string =>
  fault === undefined ? KIND[kind] : `${KIND[kind]}, ${FAULT[fault]}`;

export const verdictText = ({ verdict, withheld }: SortedReport): string =>
  withheld === true ? 'not read by the agent' : VERDICT[verdict];

const NOTED: Readonly<Record<NonNullable<SortedReport['security']>, string>> = {
  agent: 'an agent says so',
  words: 'by words of the report',
  before: 'marked before the report was changed',
};

/** What stands under a report's title, as name and text. */
export function detailsOf(report: SortedReport): readonly (readonly [string, string])[] {
  const { security, duplicateOf, problem, why, areas, questions, url } = report;
  return [
    ...(security === undefined
      ? []
      : [['Security', `${NOTED[security]}; do not discuss it in public`] as const]),
    ...(report.outdated === true
      ? [['Out of date', 'this may no longer be true; sort again'] as const]
      : []),
    ...(duplicateOf === undefined ? [] : [['Repeats', duplicateOf] as const]),
    ['Problem', problem],
    ['Why', why],
    ...(areas.length === 0 ? [] : [['Touches', areas.join(', ')] as const]),
    ...questions.map((question) => ['For you', question] as const),
    ...(url === undefined ? [] : [['Link', url] as const]),
  ];
}

const rank = ({ security, duplicateOf, questions, verdict }: SortedReport): number => {
  if (security !== undefined) return 0;
  if (duplicateOf !== undefined) return 4;
  if (verdict === 'not-real') return 3;
  return questions.length > 0 ? 1 : 2;
};

/** Security first, then what needs the person, then the rest; what repeats another comes last. */
export const bySeverity = (reports: readonly SortedReport[]): readonly SortedReport[] =>
  reports.toSorted((a, b) => rank(a) - rank(b));

export const sortedText = (report: SortedReport): string =>
  [
    `${report.key}: ${report.title} (${kindText(report)}; ${verdictText(report)})`,
    ...detailsOf(report).map(([name, text]) => `  ${name}: ${text}`),
    '',
  ].join('\n');
