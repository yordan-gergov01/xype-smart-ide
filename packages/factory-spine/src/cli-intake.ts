import { setTimeout as sleep } from 'node:timers/promises';

import { assertSubscription } from '#spine/claude-auth.ts';
import { requirePublishedBase } from '#spine/code-host.ts';
import {
  claudeOf,
  jobLine,
  orchestratorFor,
  runPlan,
  type FactoryCommand,
} from '#spine/cli-run.ts';
import { FactoryError, IssueRefusedError, IssueSourceError } from '#spine/errors.ts';
import { admitIssue, FACTORY_LABEL, issueFile, type IssueSource } from '#spine/issues.ts';
import { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
import { assertNothingRuns } from '#spine/owner-decisions.ts';
import type { Orchestrator } from '#spine/orchestrator.ts';

/** New jobs one `watch` starts before it stops and a person starts it again. */
export const WATCH_MAX_JOBS = 5;
/** Failed polls in a row (offline, `gh` signed out) before a watch gives up. */
export const WATCH_MAX_FAILED_POLLS = 10;
/** Failed reads of one issue before a watch skips it. */
export const WATCH_MAX_FAILED_READS = 3;

/**
 * A job for an issue the source admits: open, labelled `factory`, opened by a writer. Its
 * text is fetched once, here, into `issue.md`; later edits on GitHub never reach the job.
 */
async function jobFor(source: IssueSource, issue: number, command: FactoryCommand): Promise<Job> {
  const text = issueFile(await admitIssue(source, issue, command.wiring.signal));
  const folder = new JobFolder(command.root);
  await assertNothingRuns(command.spine, folder);
  const job = await command.spine.create(issue);
  await folder.write(job.id, 'issue.md', text);
  return job;
}

/** `create <issue>` with the project's issue source. */
export async function createFromIssue(issue: number, command: FactoryCommand): Promise<Job> {
  return jobFor(await command.wiring.issues(command.root), issue, command);
}

interface Watch {
  readonly command: FactoryCommand;
  readonly source: IssueSource;
  readonly orchestrator: Orchestrator;
  readonly sha: string;
  /** Issues refused or unreadable in this watch; the next watch asks again. */
  readonly skipped: Set<number>;
  /** Failed reads per issue so far. */
  readonly unread: Map<number, number>;
}

/**
 * A new job for the issue, or undefined: a refused issue is skipped for this watch, one
 * that could not be read is tried again at the next poll, up to WATCH_MAX_FAILED_READS.
 */
async function newJob(watch: Watch, issue: number): Promise<Job | undefined> {
  const { command } = watch;
  try {
    return await jobFor(watch.source, issue, command);
  } catch (error) {
    if (command.wiring.signal.aborted) throw error;
    if (error instanceof IssueRefusedError) {
      watch.skipped.add(issue);
      command.out(`issue-${String(issue)} skipped: ${error.message}`);
      return undefined;
    }
    if (!(error instanceof IssueSourceError)) throw error;
    const failed = (watch.unread.get(issue) ?? 0) + 1;
    watch.unread.set(issue, failed);
    if (failed >= WATCH_MAX_FAILED_READS) watch.skipped.add(issue);
    const next = failed >= WATCH_MAX_FAILED_READS ? 'skipped' : 'trying again later';
    command.out(`issue-${String(issue)} not read: ${error.message}; ${next}`);
    return undefined;
  }
}

/** One poll: new admitted issues become jobs and run until they need a person. */
async function poll(watch: Watch, room: number): Promise<number> {
  const { command, source, skipped } = watch;
  const { signal } = command.wiring;
  const labelled = await source.labelled(FACTORY_LABEL, signal);
  const known = new Set((await command.spine.list()).map((job) => job.issue));
  const fresh = [...labelled].filter((n) => !known.has(n) && !skipped.has(n));
  let started = 0;
  for (const issue of fresh.sort((a, b) => a - b).slice(0, room)) {
    if (signal.aborted) break;
    const job = await newJob(watch, issue);
    if (job === undefined) continue;
    started += 1;
    command.out(jobLine(await watch.orchestrator.run(job.id, signal, watch.sha)));
  }
  return started;
}

/** Waits between polls; false once the person stopped the watch. */
async function pause(ms: number, signal: AbortSignal): Promise<boolean> {
  try {
    await sleep(ms, undefined, { signal });
    return true;
  } catch {
    return false;
  }
}

/**
 * Polls, one job at a time, until the cap, a stop, or too many failed polls in a row. A
 * failed poll is retried; any error from a run ends the watch.
 */
async function loop(watch: Watch): Promise<number> {
  const { out, wiring } = watch.command;
  let started = 0;
  let failed = 0;
  while (started < WATCH_MAX_JOBS) {
    try {
      started += await poll(watch, WATCH_MAX_JOBS - started);
      failed = 0;
    } catch (error) {
      if (!(error instanceof IssueSourceError)) throw error;
      if (wiring.signal.aborted) break;
      failed += 1;
      out(`watch: ${error.message}; trying again`);
      if (failed >= WATCH_MAX_FAILED_POLLS) {
        out(`watch: ${String(failed)} polls in a row failed; stopped.`);
        return 1;
      }
    }
    if (started >= WATCH_MAX_JOBS) {
      out(`watch started ${String(WATCH_MAX_JOBS)} jobs; run watch again to go on.`);
      return 0;
    }
    if (!(await pause(wiring.watchEvery, wiring.signal))) break;
  }
  out('Stopped watching.');
  return 0;
}

/**
 * `watch`: after one yes, polls for new `factory` issues and runs each new job up to spec
 * approval, at most WATCH_MAX_JOBS of them, one at a time.
 */
export async function watchIssues(command: FactoryCommand): Promise<number> {
  const { wiring, out } = command;
  if (!command.interactive) {
    throw new FactoryError('watch needs a person at an interactive terminal');
  }
  const claude = claudeOf(wiring);
  assertSubscription(await claude.auth.status(wiring.signal));
  const source = await wiring.issues(command.root);
  const host = await wiring.host(command.root);
  const orchestrator = await orchestratorFor(command, claude.runner, host);
  const { sha, config } = await orchestrator.preview();
  await requirePublishedBase(host, sha, wiring.signal);
  const every = Math.round(wiring.watchEvery / 1000);
  out(
    `watch looks for new open issues labelled ${FACTORY_LABEL} every ${String(every)} s and ` +
      `runs at most ${String(WATCH_MAX_JOBS)} new jobs from base ${sha.slice(0, 12)}, each ` +
      'until it needs you. Stages use your Claude plan:',
  );
  runPlan(config).forEach((line) => {
    out(line);
  });
  if (!(await wiring.confirm('Start watching? [y/N] '))) {
    out('Nothing ran.');
    return 0;
  }
  return loop({ command, source, orchestrator, sha, skipped: new Set(), unread: new Map() });
}
