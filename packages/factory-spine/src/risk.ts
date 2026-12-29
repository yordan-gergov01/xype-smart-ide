import type { RiskRule } from 'factory-pack';
import { DOCUMENTS } from 'xype-config';

import { RiskRulesInvalidError } from '#spine/errors.ts';
import { isRecord, onlyKeys } from '#spine/fields.ts';
import { compileGlob } from '#spine/glob.ts';
import { RISK_BANDS, type RiskBand } from '#spine/job.ts';

const NAME = /^[a-z0-9-]{1,40}$/;

/** The band rules give a change, and the names of the rules that set it (never paths). */
export interface RuleBand {
  readonly band: RiskBand;
  readonly reasons: readonly string[];
}

function fail(problem: string): never {
  throw new RiskRulesInvalidError(problem);
}

function globsOf(value: unknown, at: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > DOCUMENTS.maxRiskGlobs) {
    fail(`${at}.paths must list 1 to ${String(DOCUMENTS.maxRiskGlobs)} globs`);
  }
  return value.map((glob: unknown) => {
    if (typeof glob !== 'string' || glob === '' || glob.length > 200 || glob.includes('\\')) {
      fail(`${at}.paths has a glob that is empty, too long or uses \\`);
    }
    return glob;
  });
}

function ruleOf(value: unknown, index: number): RiskRule {
  const at = `rules[${String(index)}]`;
  if (!isRecord(value) || !onlyKeys(value, ['name', 'band', 'paths'])) {
    fail(`${at} has unknown or no fields`);
  }
  if (typeof value.name !== 'string' || !NAME.test(value.name))
    fail(`${at}.name is not a rule name`);
  const band = value.band;
  if (typeof band !== 'string' || !(RISK_BANDS as readonly string[]).includes(band)) {
    fail(`${at}.band must be low, medium or high`);
  }
  return { name: value.name, band: band as RiskBand, paths: globsOf(value.paths, at) };
}

/** Validates `.factory/risk.json`; errors name the problem, never the file's content. */
export function parseRiskRules(text: string): readonly RiskRule[] {
  if (Buffer.byteLength(text, 'utf8') > DOCUMENTS.maxRiskBytes) fail('the file is too large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    fail('the file is not JSON');
  }
  if (!isRecord(value) || !onlyKeys(value, ['rules']) || !Array.isArray(value.rules)) {
    fail('it must be { "rules": [...] }');
  }
  if (value.rules.length > DOCUMENTS.maxRiskRules)
    fail(`at most ${String(DOCUMENTS.maxRiskRules)} rules`);
  return value.rules.map((rule: unknown, index) => ruleOf(rule, index));
}

/** A band's order; `null` (no band yet) is below low. */
export function bandRank(band: RiskBand | null): number {
  return band === null ? -1 : RISK_BANDS.indexOf(band);
}

/** The higher of two bands; `null` counts as below low. */
export function higherBand(a: RiskBand | null, b: RiskBand): RiskBand {
  return a !== null && bandRank(a) > bandRank(b) ? a : b;
}

/**
 * The highest band of any rule that matches any touched path (`low` when none matches).
 * Pass the pack's rules and the overlay's together: overlay rules can only add, never
 * lower. Paths use `/`; matching ignores case.
 */
export function ruleBand(paths: readonly string[], rules: readonly RiskRule[]): RuleBand {
  const touched = paths.map((path) => path.replaceAll('\\', '/').toLowerCase());
  const hits = rules.filter((rule) => {
    const globs = rule.paths.map((glob) => compileGlob(glob.toLowerCase()));
    return globs.some((matches) => touched.some((path) => matches(path)));
  });
  const band = hits.reduce<RiskBand>((top, rule) => higherBand(top, rule.band), 'low');
  const reasons = hits.filter((rule) => rule.band === band).map((rule) => rule.name);
  return { band, reasons: [...new Set(reasons)].sort() };
}
