import { createHash } from 'node:crypto';

import { BROWSER, EXPLORER } from 'xype-config';

import {
  expectationOf,
  fail,
  parsed,
  record,
  stepsOf,
  text,
  type BrowserStep,
} from '#spine/browser-checks.ts';
import { actsOnHost } from '#spine/public-text.ts';

export interface Visit {
  readonly title: string;
  readonly steps: readonly BrowserStep[];
}

/** A problem the explorer claims, with what a tool needs to reproduce it. */
export interface Finding {
  readonly title: string;
  readonly summary: string;
  /** The way to the problem. */
  readonly steps: readonly BrowserStep[];
  /** What the page shows after the steps, though it should not. */
  readonly actual: BrowserStep;
  /** What it should show there instead. */
  readonly expected: BrowserStep;
}

export interface ExploreDoc {
  readonly visits: readonly Visit[];
  readonly findings: readonly Finding[];
}

function titleOf(value: unknown, what: string): string {
  const title = text(value, what, EXPLORER.maxTitle);
  // It becomes a public title, outside any code block.
  if (actsOnHost(title)) {
    fail(`has a mention, an issue number, a link, a whole path or a mark in the title of ${what}`);
  }
  return title;
}

function findingOf(value: unknown, index: number): Finding {
  const what = `finding ${String(index + 1)}`;
  const keys = ['title', 'summary', 'steps', 'actual', 'expected'];
  const { title, summary, steps, actual, expected } = record(value, keys, what);
  const shown = expectationOf(actual, `"actual" of ${what}`, true);
  if (shown.do === 'see' && 'role' in shown.target && shown.target.name === undefined) {
    fail(`needs a name next to the role in "actual" of ${what}`);
  }
  return {
    title: titleOf(title, what),
    summary: text(summary, what, EXPLORER.maxSummary),
    steps: stepsOf(steps, what, BROWSER.maxSteps - 1),
    actual: shown,
    expected: expectationOf(expected, `"expected" of ${what}`, false),
  };
}

function visitOf(value: unknown, index: number): Visit {
  const what = `visit ${String(index + 1)}`;
  const { title, steps } = record(value, ['title', 'steps'], what);
  return { title: text(title, what), steps: stepsOf(steps, what) };
}

/** Reads the explorer's document; both lists empty means that it is done. */
export function parseExploreDoc(document: string): ExploreDoc {
  const { visits, findings } = parsed(document, ['visits', 'findings']);
  if (!Array.isArray(visits) || !Array.isArray(findings)) {
    fail('needs the lists "visits" and "findings"');
  }
  if (visits.length > EXPLORER.maxVisits)
    fail(`has more than ${String(EXPLORER.maxVisits)} visits`);
  if (findings.length > EXPLORER.maxFindings)
    fail(`has more than ${String(EXPLORER.maxFindings)} findings`);
  return { visits: visits.map(visitOf), findings: findings.map(findingOf) };
}

/** Numbers change from night to night (ids, dates, counts). */
const plain = (value: unknown): string =>
  JSON.stringify(value).toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ');

/**
 * What makes two findings the same: the last page opened without its query, the last element
 * something was done to, and what the page then shows. Made from what the tool checks, never
 * from the agent's words about it.
 */
export function fingerprintOf({ steps, actual }: Finding): string {
  const opened = steps.findLast((step) => step.do === 'open');
  const path = opened?.do === 'open' ? opened.path.replace(/\?[^#]*/, '') : '';
  const acted = steps.findLast((step) => ['click', 'fill', 'select', 'press'].includes(step.do));
  const on = acted === undefined ? [] : 'target' in acted ? [acted.do, acted.target] : [acted];
  const parts = plain([path, on, actual]);
  return createHash('sha256').update(parts, 'utf8').digest('hex').slice(0, 16);
}
