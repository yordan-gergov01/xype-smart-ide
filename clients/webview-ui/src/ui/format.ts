import type { Period, Stage } from '@/hub/hub.ts';

const DAY_MS = 86_400_000;

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const numbers = new Intl.NumberFormat('en-US');
const days = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const moments = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export const STAGE_NAMES: Readonly<Record<Stage, string>> = {
  intake: 'Intake',
  spec: 'Spec',
  'spec-approval': 'Spec approval',
  tests: 'Tests',
  build: 'Build',
  gate: 'Gate',
  review: 'Review',
  risk: 'Risk',
  pr: 'Pull request',
  merge: 'Merge',
  verify: 'Verify',
};

export function money(usd: number): string {
  return usd > 0 && usd < 0.01 ? '<$0.01' : dollars.format(usd);
}

export function whole(count: number): string {
  return numbers.format(count);
}

export function counted(count: number, one: string): string {
  return `${whole(count)} ${one}${count === 1 ? '' : 's'}`;
}

/** `of` must not be 0: a share of nothing is no number. */
export function percent(hits: number, of: number): string {
  return `${String(Math.round((hits / of) * 100))}%`;
}

/** `reviewer-code` as `Reviewer code`. */
export function named(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).replaceAll('-', ' ');
}

/** The two largest units: `3 d 4 h`, `1 h 40 min`, `45 s`. */
export function duration(seconds: number): string {
  if (seconds < 59.5) return `${String(Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  if (minutes < 24 * 60) return pair(minutes, 60, 'h', 'min');
  return pair(Math.round(minutes / 60), 24, 'd', 'h');
}

function pair(amount: number, size: number, large: string, small: string): string {
  const rest = amount % size;
  const head = `${whole(Math.floor(amount / size))} ${large}`;
  return rest === 0 ? head : `${head} ${String(rest)} ${small}`;
}

export function dayName(day: string): string {
  return days.format(new Date(`${day}T00:00:00Z`));
}

export function moment(date: Date): string {
  return moments.format(date);
}

/** The last `count` UTC days, today included, as the hub counts them. */
export function lastDays(count: number, now: Date): Period {
  return { first: utcDay(now.getTime() - (count - 1) * DAY_MS), last: utcDay(now.getTime()) };
}

export function daysOf({ first, last }: Period): readonly string[] {
  const all: string[] = [];
  for (let at = Date.parse(first); at <= Date.parse(last); at += DAY_MS) all.push(utcDay(at));
  return all;
}

function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}
