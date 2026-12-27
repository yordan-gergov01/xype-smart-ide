import { DocumentRefusedError } from '#spine/errors.ts';
import { RISK_BANDS, type RiskBand } from '#spine/job.ts';
import { propertyTests, type PropertyTest } from '#spine/property-tests.ts';

/** The sections `intake.md` must have for each decision. */
export const INTAKE_SECTIONS = {
  accept: ['Summary', 'Project docs', 'Affected areas', 'Risk guess'],
  'needs-info': ['Project docs', 'Questions'],
  reject: ['Reason'],
} as const;

/** The sections every `spec.md` must have. */
export const SPEC_SECTIONS = [
  'Problem',
  'Scope',
  'Out of scope',
  'Acceptance criteria',
  'Properties',
  'Property tests',
  'Open questions',
] as const;

/** What a person can read before a decision; more could scroll the real text out of sight. */
export const MAX_DOC_LINES = 400;
export const MAX_DOC_CHARS = 32_768;

/** A list marker or emphasis agents put before a number; `.`, `)` or `:` may follow it. */
const NUMBERED = /^[ \t]{0,3}(?:[-*+][ \t]+)?(?:\*\*|__)?\d{1,4}[.):]/m;
const INDENTED = /^\s{2,}(?:[-*+]\s+)?(?:\*\*|__)?\d{1,4}[.):]/;
const PROPERTY = /^[ \t]{0,3}(?:[-*+][ \t]+)?(?:\*\*|__)?P\d{1,4}[.):]/m;
const NO_PROPERTIES = /^[^\p{L}]{0,5}none[^\p{L}]{1,5}\p{L}/iu;
const RISK = /^[^\p{L}]{0,5}(low|medium|high)\b/iu;
/** Also what the panel reads documents with: both must see the same code blocks. */
export const FENCE_OPEN = /^[ \t]*(?:(?:[-*+]|\d{1,4}[.)])[ \t]+)?(`{3,}(?=[^`]*$)|~{3,})/;
export const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

function fail(file: string, problem: string): never {
  throw new DocumentRefusedError(`the agent's ${file} ${problem}`);
}

interface Line {
  readonly line: string;
  readonly heading: string | undefined;
  /** Inside a code block, where nothing is a heading. */
  readonly fenced: boolean;
}

/** Each line with the heading it is, if any; a code block that never closes is refused. */
function* headed(file: string, text: string, mark: '## ' | '### '): Generator<Line> {
  const level = new RegExp(`^ {0,3}${mark.trim()}[ \\t]+(.*)$`);
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (fence === undefined) {
      fence = FENCE_OPEN.exec(line)?.[1];
      const heading = level.exec(line)?.[1]?.trim();
      yield { line, heading, fenced: fence !== undefined };
    } else {
      if (FENCE_CLOSE.exec(line)?.[1]?.startsWith(fence) === true) fence = undefined;
      yield { line, heading: undefined, fenced: true };
    }
  }
  if (fence !== undefined) fail(file, 'has a code block that is never closed');
}

/** The text under each `## ` heading; heading names are compared without case. */
function sections(file: string, text: string): ReadonlyMap<string, string> {
  const found = new Map<string, string[]>();
  let body: string[] = [];
  for (const { line, heading: title } of headed(file, text, '## ')) {
    if (title === undefined) {
      body.push(line);
      continue;
    }
    const heading = title.toLowerCase();
    if (found.has(heading)) fail(file, 'has the same section twice');
    body = [];
    found.set(heading, body);
  }
  return new Map([...found].map(([name, lines]) => [name, lines.join('\n').trim()]));
}

/** A part of a section under its own `### ` heading. */
export interface Part {
  readonly title: string;
  readonly body: string;
}

/**
 * The parts of a section. A `### ` line inside a code block is refused: quoted code can hold
 * a fence of its own, and the parts after it would then silently count as code.
 */
export function parts(file: string, section: string): readonly Part[] {
  const found: { title: string; lines: string[] }[] = [];
  for (const { line, heading, fenced } of headed(file, section, '### ')) {
    if (fenced && /^\s{0,3}###\s/.test(line)) {
      fail(file, 'has a "### " line inside a code block; quote code with a "~~~~" fence');
    }
    if (heading !== undefined) found.push({ title: heading, lines: [] });
    else found.at(-1)?.lines.push(line);
  }
  return found.map(({ title, lines }) => ({ title, body: lines.join('\n').trim() }));
}

/** Reads a document's sections; fails when it is too long or one of `names` has no text. */
export function required(
  file: string,
  text: string,
  names: readonly string[],
): (name: string) => string {
  if (text.length > MAX_DOC_CHARS || text.split('\n').length > MAX_DOC_LINES) {
    fail(
      file,
      `is longer than ${String(MAX_DOC_LINES)} lines or ${String(MAX_DOC_CHARS)} characters`,
    );
  }
  const found = sections(file, text);
  for (const name of names) {
    if ((found.get(name.toLowerCase()) ?? '') === '') fail(file, `has no text under "## ${name}"`);
  }
  return (name) => found.get(name.toLowerCase()) ?? '';
}

/** Intake's first risk guess; it only decides what the spec must contain. */
export function riskGuess(intake: string): RiskBand {
  const text = required('intake.md', intake, ['Risk guess'])('Risk guess');
  if (!RISK.test(text)) fail('intake.md', 'does not start its risk guess with a band');
  // "low to medium: ..." names two bands before its reason; the higher one counts.
  const opening = (text.split(/[:.,;\n]/, 1)[0] ?? '').toLowerCase();
  return RISK_BANDS.findLast((band) => new RegExp(`\\b${band}\\b`).test(opening)) ?? 'high';
}

/** Intake's numbered questions, to keep next to the person's answers. */
export function questionsOf(intake: string): string {
  return required('intake.md', intake, ['Questions'])('Questions');
}

/** Intake starts from the project's documentation; an answer that names none of it did not. */
function checkDocsRead(section: string, docs: readonly string[]): void {
  if (docs.length > 0 && !docs.some((path) => section.includes(`\`${path}\``))) {
    fail(
      'intake.md',
      'names no file of project-docs.md in backticks under "## Project docs"; read them first',
    );
  }
}

/** Refuses an `intake.md` without the sections its decision needs; `docs` are the project's. */
export function checkIntake(text: string, decision: string, docs: readonly string[]): void {
  if (decision === 'accept') {
    checkDocsRead(required('intake.md', text, INTAKE_SECTIONS.accept)('Project docs'), docs);
    riskGuess(text);
  } else if (decision === 'reject') {
    required('intake.md', text, INTAKE_SECTIONS.reject);
  } else {
    const section = required('intake.md', text, INTAKE_SECTIONS['needs-info']);
    checkDocsRead(section('Project docs'), docs);
    if (!NUMBERED.test(section('Questions'))) fail('intake.md', 'has no numbered question');
  }
}

/**
 * What a review of the tests must cover: `C1` for the first acceptance criterion, `P1` for
 * the first property, as the spec numbers them.
 */
export function specItems(spec: string): readonly string[] {
  const section = required('spec.md', spec, SPEC_SECTIONS);
  const numbers = (text: string, mark: RegExp): string[] =>
    text
      .split('\n')
      .filter((line) => !/^\s{2}/.test(line) && mark.test(line))
      .flatMap((line) => /\d+/.exec(line) ?? []);
  const items = [
    ...numbers(section('Acceptance criteria'), NUMBERED).map((n) => `C${n}`),
    ...numbers(section('Properties'), PROPERTY).map((n) => `P${n}`),
  ];
  if (new Set(items).size !== items.length) {
    fail('spec.md', 'uses the number of a criterion or a property twice');
  }
  return items;
}

/** The property test files the spec holds. */
export function specTests(spec: string): readonly PropertyTest[] {
  return propertyTests(required('spec.md', spec, SPEC_SECTIONS)('Property tests'));
}

/**
 * Refuses a `spec.md` a reviewer could not check against: every section, numbered
 * acceptance criteria, and numbered properties (`P1. …`) from the medium band on. A low
 * risk spec may say `None: <reason>` instead.
 */
export function checkSpec(text: string, guess: RiskBand): void {
  const section = required('spec.md', text, SPEC_SECTIONS);
  const criteria = section('Acceptance criteria');
  if (!NUMBERED.test(criteria)) {
    fail('spec.md', 'has no numbered acceptance criterion');
  }
  // `specItems` takes an indented number for a part of the criterion above it.
  if (criteria.split('\n').some((line) => INDENTED.test(line))) {
    fail(
      'spec.md',
      'has an indented numbered line under "## Acceptance criteria"; start each at the margin',
    );
  }
  specItems(text);
  propertyTests(section('Property tests'));
  const properties = section('Properties');
  if (PROPERTY.test(properties)) return;
  if (guess !== 'low') fail('spec.md', `has no numbered property, required at ${guess} risk`);
  if (!NO_PROPERTIES.test(properties)) {
    fail('spec.md', 'names no property and gives no reason ("None: ...")');
  }
}
