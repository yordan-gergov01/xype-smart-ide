import { ConfigInvalidError } from '#spine/errors.ts';
import { parseFactoryConfig, type JobLimits } from '#spine/factory-config.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
import { jsonLines, RUNS_FILE } from '#spine/run-lines.ts';

/** What the runs of a job used so far: turns and money of its agents, time also of the checks. */
export interface Usage {
  readonly turns: number;
  /** Claude Code's own estimate, not a bill. */
  readonly costUsd: number;
  readonly ms: number;
}

type Line = Readonly<Record<string, unknown>>;

const amount = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

const NOTHING: Usage = { turns: 0, costUsd: 0, ms: 0 };

const plus = (a: Usage, b: Usage): Usage => ({
  turns: a.turns + b.turns,
  costUsd: a.costUsd + b.costUsd,
  ms: a.ms + b.ms,
});

/** A run without a result has no numbers of its own: what the spine counted stands for them. */
const usedBy = (line: Line): Usage => ({
  turns: amount(line.turns ?? line.countedTurns),
  costUsd: amount(line.costUsd ?? line.countedUsd),
  // The spine's own clock where it is noted.
  ms: Math.max(amount(line.tookMs), amount(line.durationMs)),
});

/**
 * Adds up a job's `runs.jsonl`. A run that began and never ended (its spine was killed)
 * counts with all it was allowed: nobody knows what it used, and a job must not get more by
 * being killed. `running` leaves the last one out, for a person who watches it work.
 */
export function usageOf(runs: string, { running = false } = {}): Usage {
  const open = new Map<unknown, Line>();
  let used = NOTHING;
  for (const line of jsonLines(runs)) {
    if (line.began === true) {
      open.set(line.run, line);
      continue;
    }
    if (line.run !== undefined) open.delete(line.run);
    used = plus(used, usedBy(line));
  }
  const cut = [...open.values()];
  if (running) cut.pop();
  return cut
    .map((line) => ({
      turns: amount(line.maxTurns),
      costUsd: amount(line.maxBudgetUsd),
      ms: amount(line.maxMs),
    }))
    .reduce(plus, used);
}

/** What a job may use by now: its limits once, and once more each time a person allowed it. */
export function allowedFor(job: Job, limits: JobLimits): Usage {
  const times = 1 + job.history.filter(({ event }) => event === 'limit.raised').length;
  return {
    turns: limits.maxTurns * times,
    costUsd: limits.maxBudgetUsd * times,
    ms: limits.maxMinutes * 60_000 * times,
  };
}

/** What is left; never below nothing. */
export const leftOf = (allowed: Usage, used: Usage): Usage => ({
  turns: Math.max(0, allowed.turns - used.turns),
  costUsd: Math.max(0, Math.floor((allowed.costUsd - used.costUsd) * 100) / 100),
  ms: Math.max(0, allowed.ms - used.ms),
});

/** The limit that is used up, in words; undefined while an agent could still begin. */
export function usedUpLimit(left: Usage): string | undefined {
  if (left.turns < 1) return 'turns';
  if (left.costUsd < 0.01) return 'budget';
  return left.ms <= 0 ? 'working time' : undefined;
}

/** A job's own numbers, for a person. */
export interface JobUsage {
  readonly used: Usage;
  readonly allowed: Usage;
}

/** Undefined before the job's first run, which records its limits, or when they are unreadable. */
export async function jobUsage(
  folder: JobFolder,
  job: Job,
  how: { readonly running?: boolean } = {},
): Promise<JobUsage | undefined> {
  const config = await folder.read(job.id, 'base/config.json');
  if (config === undefined) return undefined;
  try {
    const allowed = allowedFor(job, parseFactoryConfig(config).job);
    return { used: usageOf((await folder.read(job.id, RUNS_FILE)) ?? '', how), allowed };
  } catch (error) {
    // The run itself says what is wrong with it.
    if (error instanceof ConfigInvalidError) return undefined;
    throw error;
  }
}

const minutes = (ms: number): string => String(Math.ceil(ms / 60_000));

/** `120 of 600 turns, $4.10 of $60.00, 35 of 480 minutes`. */
export function usageText(used: Usage, allowed: Usage): string {
  return (
    `${String(used.turns)} of ${String(allowed.turns)} turns, ` +
    `$${used.costUsd.toFixed(2)} of $${allowed.costUsd.toFixed(2)}, ` +
    `${minutes(used.ms)} of ${minutes(allowed.ms)} minutes`
  );
}
