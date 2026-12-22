import { StageOutputError } from '#spine/errors.ts';
import { RISK_BANDS, type RiskBand } from '#spine/job.ts';
import { propertyTests, type PropertyTest } from '#spine/property-tests.ts';

/** The sections `intake.md` must have for each decision. */
export const INTAKE_SECTIONS = {
  accept: ['Summary', 'Affected areas', 'Risk guess'],
  'needs-info': ['Questions'],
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
const PROPERTY = /^[ \t]{0,3}(?:[-*+][ \t]+)?(?:\*\*|__)?P\d{1,4}[.):]/m;
const NO_PROPERTIES = /^[^\p{L}]{0,5}none[^\p{L}]{1,5}\p{L}/iu;
const RISK = /^[^\p{L}]{0,5}(low|medium|high)\b/iu;
const FENCE_OPEN = /^[ \t]*(?:(?:[-*+]|\d{1,4}[.)])[ \t]+)?(`{3,}|~{3,})/;
const FENCE_CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

function fail(file: string, problem: string): never {
  throw new StageOutputError(`the agent's ${file} ${problem}`);
}

/** Each line with the `## ` heading it is, if any; inside a code fence nothing is a heading. */
function* headed(text: string): Generator<{ line: string; heading: string | undefined }> {
  let fence: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (fence === undefined) {
      fence = FENCE_OPEN.exec(line)?.[1];
      const heading = line.startsWith('## ') ? line.slice(3).trim().toLowerCase() : undefined;
      yield { line, heading };
    } else {
      if (FENCE_CLOSE.exec(line)?.[1]?.startsWith(fence) === true) fence = undefined;
      yield { line, heading: undefined };
    }
  }
}

/** The text under each `## ` heading; heading names are compared without case. */
function sections(file: string, text: string): ReadonlyMap<string, string> {
  const found = new Map<string, string[]>();
  let body: string[] = [];
  for (const { line, heading } of headed(text)) {
    if (heading === undefined) {
      body.push(line);
      continue;
    }
    if (found.has(heading)) fail(file, 'has the same section twice');
    body = [];
    found.set(heading, body);
  }
  return new Map([...found].map(([name, lines]) => [name, lines.join('\n').trim()]));
}

function required(file: string, text: string, names: readonly string[]): (name: string) => string {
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
  return required('intake.md', intake, INTAKE_SECTIONS['needs-info'])('Questions');
}

/** Refuses an `intake.md` without the sections its decision needs. */
export function checkIntake(text: string, decision: string): void {
  if (decision === 'accept') {
    required('intake.md', text, INTAKE_SECTIONS.accept);
    riskGuess(text);
  } else if (decision === 'reject') {
    required('intake.md', text, INTAKE_SECTIONS.reject);
  } else {
    const section = required('intake.md', text, INTAKE_SECTIONS['needs-info']);
    if (!NUMBERED.test(section('Questions'))) fail('intake.md', 'has no numbered question');
  }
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
  if (!NUMBERED.test(section('Acceptance criteria'))) {
    fail('spec.md', 'has no numbered acceptance criterion');
  }
  propertyTests(section('Property tests'));
  const properties = section('Properties');
  if (PROPERTY.test(properties)) return;
  if (guess !== 'low') fail('spec.md', `has no numbered property, required at ${guess} risk`);
  if (!NO_PROPERTIES.test(properties)) {
    fail('spec.md', 'names no property and gives no reason ("None: ...")');
  }
}
