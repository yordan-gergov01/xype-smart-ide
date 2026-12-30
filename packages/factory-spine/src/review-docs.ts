import { REVIEW_LENSES, type ReviewLens } from 'factory-pack';

import { DocumentRefusedError } from '#spine/errors.ts';
import { parts, required } from '#spine/stage-docs.ts';

export type Severity = 'blocker' | 'major' | 'minor';

/** One finding of a reviewer, as its review names it. */
export interface Finding {
  readonly lens: ReviewLens;
  /** `F1`, `F2`, ... within its review. */
  readonly id: string;
  readonly severity: Severity;
  readonly title: string;
  readonly body: string;
}

/** Agents write the same heading with brackets, dashes, bold or code marks; all are read. */
const FINDING =
  /^[*_`\s]*(F\d{1,3})(?=[^\p{L}\p{N}])[*_`\s([:–—-]*(blocker|major|minor)(?![\p{L}\p{N}])[*_\s)\]:–—-]*(.*)$/iu;
const SCENARIO = /^[ \t]{0,6}(?:[-+] +)?scenario\b[^\p{L}\p{N}]{0,200}[\p{L}\p{N}]/imu;
const NONE = /^[^\p{L}]{0,5}(?:none|no findings)(?!\p{L})/iu;
/** The items a coverage line is about, and what it says about them. */
const COVERAGE =
  /^[\s|]*(?:[-+]|\d{1,3}[.)])?[\s|]*((?:[CP]\d{1,4}(?:\s*[,&/]\s*|\s+and\s+)?){1,50})(.*)$/i;
const NOT_COVERED = /\bMISSING\b/;
const NOT_COVERED_FIRST =
  /^[^\p{L}\p{N}]*(?:missing|none|not covered|not tested|no tests?|uncovered)(?![\p{L}\p{N}./-])/iu;
const ANSWER = new RegExp(
  `^(?:review(?:er)?[ -])?(${REVIEW_LENSES.join('|')})\\W{1,5}(F\\d{1,3})\\b\\W{0,5}` +
    '(?:(?:blocker|major|minor)\\b\\W{0,5})?(stands|refuted)\\b',
  'i',
);

const plain = (text: string): string => text.replace(/[*_`]/g, '');

/** Blockers and majors send a change back; minors are only recorded. */
export const blocks = ({ severity }: Finding): boolean => severity !== 'minor';

/** What became of one lens's findings in one round. */
export interface LensTally {
  readonly lens: ReviewLens;
  readonly blockers: number;
  readonly majors: number;
  readonly minors: number;
  /** The blockers and majors that the refuter rejected. */
  readonly refuted: number;
}

/** Counts each lens that judged a round, also one that found nothing. */
export function tallies(
  lenses: readonly ReviewLens[],
  findings: readonly Finding[],
  refuted: readonly Finding[],
): readonly LensTally[] {
  return lenses.map((lens) => {
    const own = findings.filter((finding) => finding.lens === lens);
    const count = (severity: Severity): number =>
      own.filter((finding) => finding.severity === severity).length;
    return {
      lens,
      blockers: count('blocker'),
      majors: count('major'),
      minors: count('minor'),
      refuted: refuted.filter((finding) => finding.lens === lens).length,
    };
  });
}

function fail(file: string, problem: string): never {
  throw new DocumentRefusedError(`the agent's ${file} ${problem}`);
}

function findingsOf(lens: ReviewLens, file: string, section: string): Finding[] {
  const found = parts(file, section).map(({ title, body }) => {
    const [, id, severity, name = ''] = FINDING.exec(title) ?? [];
    if (id === undefined || severity === undefined) {
      fail(file, 'has a finding that is not "### F1 (blocker|major|minor): title"');
    }
    if (!SCENARIO.test(plain(body))) fail(file, 'has a finding without a "Scenario:" line');
    return {
      lens,
      id: id.toUpperCase(),
      severity: severity.toLowerCase() as Severity,
      title: name.replace(/[*_\s]+$/, ''),
      body,
    };
  });
  if (found.length === 0 && !NONE.test(plain(section))) {
    fail(file, 'has neither a finding nor "None" under "## Findings"');
  }
  if (new Set(found.map((f) => f.id)).size !== found.length) {
    fail(file, 'uses a finding number twice');
  }
  return found;
}

/** Nobody can write a test for it, such as the wording of a text; the reason must follow. */
const UNTESTABLE = /^[^\p{L}\p{N}]*UNTESTABLE\b/iu;
const REASON = /UNTESTABLE\b[^\p{L}\p{N}]+[\p{L}\p{N}]/iu;

/** The items one coverage line speaks about, and whether it names a test for them. */
function coverageOf(line: string): { readonly items: readonly string[]; readonly has: boolean } {
  const [, names = '', says = ''] = COVERAGE.exec(line) ?? [];
  if (!/[\p{L}\p{N}]/u.test(says)) return { items: [], has: false };
  const has = !NOT_COVERED.test(says) && !NOT_COVERED_FIRST.test(says);
  return { items: (names.match(/[CP]\d+/gi) ?? []).map((name) => name.toUpperCase()), has };
}

/** The items a coverage section says no test can show; a person has to judge them. */
export function untestable(section: string): readonly string[] {
  const lines = plain(section)
    .split('\n')
    .filter((line) => UNTESTABLE.test(COVERAGE.exec(line)?.[2] ?? ''));
  return [...new Set(lines.flatMap((line) => coverageOf(line).items))];
}

/** Whether every item has a test, or a reason why none can be written; an item no line speaks about is refused. */
export function allCovered(file: string, section: string, items: readonly string[]): boolean {
  const covered = new Map<string, boolean>();
  for (const line of plain(section).split('\n')) {
    const { items: named, has } = coverageOf(line);
    for (const item of named) {
      // One line that says it is missing outweighs any other.
      covered.set(item, has && covered.get(item) !== false);
    }
  }
  const left = items.filter((item) => !covered.has(item));
  const bare =
    untestable(section).length > 0 &&
    plain(section)
      .split('\n')
      .some((line) => UNTESTABLE.test(COVERAGE.exec(line)?.[2] ?? '') && !REASON.test(line));
  if (bare) fail(file, 'says UNTESTABLE without a reason under "## Coverage"');
  if (left.length > 0) fail(file, `says nothing under "## Coverage" about ${left.join(', ')}`);
  return items.every((item) => covered.get(item) === true);
}

/**
 * The findings of a review, after checking that its verdict follows from them. `items` are
 * the spec's criteria and properties, which the tests lens must account for one by one.
 */
export function checkReview(
  lens: ReviewLens,
  review: { readonly text: string; readonly word: string },
  items: readonly string[],
): readonly Finding[] {
  const file = `review-${lens}.md`;
  const tests = lens === 'tests' && items.length > 0;
  const section = required(file, review.text, tests ? ['Findings', 'Coverage'] : ['Findings']);
  const found = findingsOf(lens, file, section('Findings'));
  const blocked = found.some(blocks);
  if (blocked !== (review.word === 'CHANGES')) {
    fail(file, 'has a verdict that does not fit its findings (CHANGES needs a blocker or a major)');
  }
  if (tests && !allCovered(file, section('Coverage'), items) && !blocked) {
    fail(file, 'has a MISSING test without a blocker or a major finding');
  }
  return found;
}

/** For each `<lens> F1`, whether it is refuted. */
function answersOf(file: string, section: string): ReadonlyMap<string, boolean> {
  const given = new Map<string, boolean>();
  for (const { title, body } of parts(file, section)) {
    const [, lens = '', id = '', word = ''] = ANSWER.exec(plain(title)) ?? [];
    if (word === '') fail(file, 'has an answer that is not "### <lens> F1: stands|refuted"');
    if (body === '') fail(file, 'has an answer without a reason');
    const key = `${lens.toLowerCase()} ${id.toUpperCase()}`;
    if (given.has(key)) fail(file, `answers ${key} twice`);
    given.set(key, word.toLowerCase() === 'refuted');
  }
  return given;
}

/**
 * The blockers and majors the refuter rejected. Each of them needs exactly one answer, and
 * the verdict must follow from the answers: the spine decides on them, not on the verdict.
 * An answer to a minor is ignored; one to a finding nobody made is refused.
 */
export function checkAnswers(
  answers: { readonly text: string; readonly word: string },
  findings: readonly Finding[],
): readonly Finding[] {
  const file = 'refute.md';
  const given = answersOf(file, required(file, answers.text, ['Answers'])('Answers'));
  const keyOf = (finding: Finding): string => `${finding.lens} ${finding.id}`;
  const known = new Set(findings.map(keyOf));
  const unknown = [...given.keys()].filter((key) => !known.has(key));
  if (unknown.length > 0) fail(file, `answers ${unknown.join(', ')}, which no review has`);
  const open = findings.filter(blocks);
  const left = open.map(keyOf).filter((key) => !given.has(key));
  if (left.length > 0) fail(file, `does not answer ${left.join(', ')}`);
  const refuted = open.filter((finding) => given.get(keyOf(finding)) === true);
  if ((refuted.length === open.length) !== (answers.word === 'PASS')) {
    fail(file, 'has a verdict that does not fit its answers');
  }
  return refuted;
}
