import { TRIAGE } from 'xype-config';

import { fail, oneOf, parsed, record, text } from '#spine/browser-checks.ts';

export const REPORT_KINDS = ['bug', 'wish', 'question', 'other'] as const;
export const FAULTS = [
  'crash',
  'wrong-result',
  'data',
  'access',
  'slow',
  'display',
  'other',
] as const;
export const VERDICTS = ['real', 'doubtful', 'not-real'] as const;

/** What the agent says about one report. */
export interface TriageAnswer {
  /** The name the spine gave the report for this look: `r1`. */
  readonly id: string;
  readonly title: string;
  readonly kind: (typeof REPORT_KINDS)[number];
  /** Only a bug has one. */
  readonly fault?: (typeof FAULTS)[number];
  readonly problem: string;
  readonly verdict: (typeof VERDICTS)[number];
  readonly why: string;
  /** Files or folders of the project, as git writes them. */
  readonly areas: readonly string[];
  readonly security: boolean;
  /** Another report of this look, or something known before. */
  readonly duplicateOf?: string;
  /** What a person has to find out or decide. */
  readonly questions: readonly string[];
}

/** What an answer may speak of: anything else in it is made up. */
export interface TriageFacts {
  readonly ids: readonly string[];
  /** Names of jobs and of reports that were sorted before. */
  readonly known: ReadonlySet<string>;
  /** Every file of the commit the agent read. */
  readonly paths: readonly string[];
}

function list(value: unknown, max: number, what: string): readonly unknown[] {
  if (!Array.isArray(value)) return fail(`needs a list in ${what}`);
  if (value.length > max) fail(`has more than ${String(max)} entries in ${what}`);
  return value;
}

const KEYS = [
  'id',
  'title',
  'kind',
  'fault',
  'problem',
  'verdict',
  'why',
  'areas',
  'security',
  'duplicateOf',
  'questions',
];

function answerFrom(value: unknown, index: number): TriageAnswer {
  const what = `report ${String(index + 1)}`;
  const given = record(value, KEYS, what);
  const kind = oneOf(REPORT_KINDS, given.kind, `"kind" of ${what}`);
  const verdict = oneOf(VERDICTS, given.verdict, `"verdict" of ${what}`);
  if ((kind === 'bug') !== (given.fault !== undefined)) {
    fail(`needs a "fault" for a bug and for nothing else in ${what}`);
  }
  if (typeof given.security !== 'boolean') fail(`needs true or false in "security" of ${what}`);
  const questions = list(given.questions, TRIAGE.maxQuestions, `"questions" of ${what}`).map(
    (question) => text(question, `"questions" of ${what}`, TRIAGE.maxQuestion),
  );
  if (verdict === 'doubtful' && questions.length === 0) {
    fail(`says what a person has to find out nowhere in ${what}, which is doubtful`);
  }
  const areas = list(given.areas, TRIAGE.maxAreas, `"areas" of ${what}`).map((area) =>
    text(area, `"areas" of ${what}`, TRIAGE.maxArea).replace(/\/$/, ''),
  );
  return {
    id: text(given.id, `"id" of ${what}`, 10),
    title: text(given.title, `"title" of ${what}`, TRIAGE.maxTitle),
    kind,
    ...(given.fault !== undefined && { fault: oneOf(FAULTS, given.fault, `"fault" of ${what}`) }),
    problem: text(given.problem, `"problem" of ${what}`, TRIAGE.maxText),
    verdict,
    why: text(given.why, `"why" of ${what}`, TRIAGE.maxText),
    areas: [...new Set(areas)],
    security: given.security,
    ...(given.duplicateOf !== undefined && {
      duplicateOf: text(given.duplicateOf, `"duplicateOf" of ${what}`, TRIAGE.maxArea),
    }),
    questions,
  };
}

/** Every file, and every folder that holds one. */
function places(paths: readonly string[]): ReadonlySet<string> {
  const all = new Set(paths);
  for (const path of paths) {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
      all.add(path.slice(0, at));
    }
  }
  return all;
}

/** A duplicate points to something that stands for itself, so none can hide behind another. */
function checkOriginals(answers: readonly TriageAnswer[], known: ReadonlySet<string>): void {
  const byId = new Map(answers.map((answer) => [answer.id, answer]));
  for (const { id, duplicateOf } of answers) {
    if (duplicateOf === undefined || known.has(duplicateOf)) continue;
    const original = byId.get(duplicateOf);
    if (original === undefined) fail(`names an unknown report in "duplicateOf" of ${id}`);
    if (original.id === id) fail(`calls ${id} a duplicate of itself`);
    if (original.duplicateOf !== undefined) {
      fail(`points ${id} to ${original.id}, which is a duplicate; name the original`);
    }
  }
}

/** Reads the agent's document: one answer for every report, about things that exist. */
export function parseTriageDoc(
  document: string,
  { ids, known, paths }: TriageFacts,
): readonly TriageAnswer[] {
  const { reports } = parsed(document, ['reports']);
  const answers = list(reports, ids.length, '"reports"').map(answerFrom);
  const missing = ids.filter((id) => answers.filter((answer) => answer.id === id).length !== 1);
  if (missing.length > 0 || answers.length !== ids.length) {
    fail(`needs exactly one entry for each report; look at ${missing.join(', ')}`);
  }
  const there = places(paths);
  for (const { id, areas } of answers) {
    if (!areas.every((area) => there.has(area))) {
      fail(`names a file or folder the project does not have in "areas" of ${id}`);
    }
  }
  checkOriginals(answers, known);
  return answers;
}

/**
 * Words that make a report a matter of security whatever the agent says: a report could talk it
 * into silence. Too many marks cost a glance, a missing one can cost much more.
 */
const SECURITY = new RegExp(
  [
    'vulnerab',
    'exploit',
    'security',
    String.raw`\bCVE-\d`,
    String.raw`\b(?:xss|csrf|ssrf|rce|sqli)\b`,
    'injection',
    'password',
    'passwd',
    'credential',
    String.raw`\b(?:api|access|secret|private)[ _-]?keys?\b`,
    String.raw`\btokens?\b`,
    'bypass',
    String.raw`\badmin`,
    String.raw`\b(?:log|sign)(?:ged|ging|ed|ing)?[ -]?in(?:to)?\s+(?:as|without)\b`,
    String.raw`without\s+(?:\w+\s+){0,3}(?:log|sign)(?:ged|ging|ed|ing)?[ -]?in`,
    'unauthori[sz]ed',
    'privilege',
    String.raw`\bleak`,
    String.raw`(?:someone|somebody|other|another) (?:else's|users?'?s?|people's|customers?'?s?)`,
    'уязвим',
    'парол',
    'сигурност',
    'чужд',
    'администратор',
    String.raw`без\s+(?:да\s+)?(?:\S+\s+)?(?:вход|влиз|влез|логва)`,
  ].join('|'),
  'iu',
);

/** As a person sees the text: letters in another dress, and signs without a shape, hide a word. */
export const soundsLikeSecurity = (report: string): boolean =>
  SECURITY.test(report.normalize('NFKC').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, ''));
