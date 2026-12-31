import { setTimeout as sleep } from 'node:timers/promises';

import { GITHUB, JOBS, WATCH } from 'xype-config';

import { assertSubscription } from '#spine/claude-auth.ts';
import { requirePublishedBase } from '#spine/code-host.ts';
import {
  claudeOf,
  jobLine,
  orchestratorFor,
  runPlan,
  type FactoryCommand,
} from '#spine/cli-run.ts';
import { FactoryError, IssueRefusedError, InboundSourceError } from '#spine/errors.ts';
import { eventKey, waitingAt, type InboundEvent, type InboundSource } from '#spine/inbound.ts';
import { admitIssue, issueFile } from '#spine/issues.ts';
import { JobFolder } from '#spine/job-folder.ts';
import type { Job } from '#spine/job.ts';
import { assertNothingRuns } from '#spine/owner-decisions.ts';
import type { Orchestrator } from '#spine/orchestrator.ts';

/** The event a job began with: jobs are numbered like the issues of GitHub. */
const beganWith = (issue: number): InboundEvent => ({ source: GITHUB.source, ref: String(issue) });

/**
 * The number of the job for an event. Only here is a ref turned into a job, and only for
 * GitHub: the same number at another source would be another job's folder and branch.
 */
function jobNumber(event: InboundEvent): number {
  const issue = Number(event.ref);
  if (!Number.isSafeInteger(issue) || eventKey(beganWith(issue)) !== eventKey(event)) {
    throw new IssueRefusedError(
      `issue ${event.ref} is not from GitHub, and jobs come only from there`,
    );
  }
  return issue;
}

/**
 * A job for an issue the source admits: open, labelled `factory`, opened by a writer. Its
 * text is fetched once, here, into `issue.md`; later edits at the source never reach the job.
 */
async function jobFor(source: InboundSource, ref: string, command: FactoryCommand): Promise<Job> {
  const issue = jobNumber({ source: source.name, ref });
  const text = issueFile(await admitIssue(source, ref, command.wiring.signal));
  const folder = new JobFolder(command.root);
  await assertNothingRuns(command.spine, folder);
  const job = await command.spine.create(issue);
  await folder.write(job.id, 'issue.md', text);
  return job;
}

/** `create <issue>` with the project's issue source. */
export async function createFromIssue(issue: number, command: FactoryCommand): Promise<Job> {
  return jobFor(await command.wiring.issues(command.root), String(issue), command);
}

interface Watch {
  readonly command: FactoryCommand;
  readonly source: InboundSource;
  readonly orchestrator: Orchestrator;
  readonly sha: string;
  /** Keys of the events refused or unreadable in this watch; the next watch asks again. */
  readonly skipped: Set<string>;
  /** Failed reads per key so far. */
  readonly unread: Map<string, number>;
}

/**
 * A new job for the issue, or undefined: a refused issue is skipped for this watch, one
 * that could not be read is tried again at the next poll, up to WATCH.maxFailedReads.
 */
async function newJob(watch: Watch, event: InboundEvent): Promise<Job | undefined> {
  const { command } = watch;
  const key = eventKey(event);
  try {
    return await jobFor(watch.source, event.ref, command);
  } catch (error) {
    if (command.wiring.signal.aborted) throw error;
    if (error instanceof IssueRefusedError) {
      watch.skipped.add(key);
      command.out(`issue-${event.ref} skipped: ${error.message}`);
      return undefined;
    }
    if (!(error instanceof InboundSourceError)) throw error;
    const failed = (watch.unread.get(key) ?? 0) + 1;
    watch.unread.set(key, failed);
    if (failed >= WATCH.maxFailedReads) watch.skipped.add(key);
    const next = failed >= WATCH.maxFailedReads ? 'skipped' : 'trying again later';
    command.out(`issue-${event.ref} not read: ${error.message}; ${next}`);
    return undefined;
  }
}

/** One poll: new admitted issues become jobs and run until they need a person. */
async function poll(watch: Watch, room: number): Promise<number> {
  const { command, source, skipped } = watch;
  const { signal } = command.wiring;
  const waiting = await waitingAt(source, signal);
  const jobs = await command.spine.list();
  const known = new Set(jobs.map((job) => eventKey(beganWith(job.issue))));
  const isNew = (key: string): boolean => !known.has(key) && !skipped.has(key);
  const fresh = waiting.filter((event) => isNew(eventKey(event)));
  let started = 0;
  for (const event of fresh.slice(0, room)) {
    if (signal.aborted) break;
    const job = await newJob(watch, event);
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
  while (started < WATCH.maxJobs) {
    try {
      started += await poll(watch, WATCH.maxJobs - started);
      failed = 0;
    } catch (error) {
      if (!(error instanceof InboundSourceError)) throw error;
      if (wiring.signal.aborted) break;
      failed += 1;
      out(`watch: ${error.message}; trying again`);
      if (failed >= WATCH.maxFailedPolls) {
        out(`watch: ${String(failed)} polls in a row failed; stopped.`);
        return 1;
      }
    }
    if (started >= WATCH.maxJobs) {
      out(`watch started ${String(WATCH.maxJobs)} jobs; run watch again to go on.`);
      return 0;
    }
    if (!(await pause(wiring.watchEvery, wiring.signal))) break;
  }
  out('Stopped watching.');
  return 0;
}

/**
 * `watch`: after one yes, polls for new `factory` issues and runs each new job up to spec
 * approval, at most WATCH.maxJobs of them, one at a time.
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
    `watch looks for new open issues labelled ${JOBS.label} every ${String(every)} s and ` +
      `runs at most ${String(WATCH.maxJobs)} new jobs from base ${sha.slice(0, 12)}, each ` +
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
