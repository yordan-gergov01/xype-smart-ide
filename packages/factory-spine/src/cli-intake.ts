import { setTimeout as sleep } from 'node:timers/promises';

import { GITHUB, JIRA, JOBS, WATCH } from 'xype-config';

import { assertSubscription } from '#spine/claude-auth.ts';
import { needsPerson } from '#spine/cli-agent.ts';
import { jiraTickets, rememberTicket } from '#spine/cli-jira.ts';
import { requirePublishedBase } from '#spine/code-host.ts';
import {
  claudeOf,
  jobLine,
  orchestratorFor,
  runPlan,
  type FactoryCommand,
} from '#spine/cli-run.ts';
import {
  FactoryError,
  InboundSourceError,
  IssueRefusedError,
  JobExistsError,
} from '#spine/errors.ts';
import { eventKey, waitingAt, type InboundEvent, type InboundSource } from '#spine/inbound.ts';
import { admitIssue, issueFile, readIssue, type Issue } from '#spine/issues.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { issueTitle } from '#spine/job-view.ts';
import { isJiraKey, jobIdFor, type IssueRef, type Job } from '#spine/job.ts';
import { assertNothingRuns } from '#spine/owner-decisions.ts';
import type { Orchestrator } from '#spine/orchestrator.ts';
import { readable } from '#spine/printable.ts';

/** The event a job began with: a number is GitHub's, a key is Jira's. */
const beganWith = (issue: IssueRef): InboundEvent => ({
  source: typeof issue === 'number' ? GITHUB.source : JIRA.source,
  ref: String(issue),
});

/** What the job for an event is about. Only here is a ref turned into a job. */
function issueOf(event: InboundEvent): IssueRef {
  const issue = isJiraKey(event.ref) ? event.ref : Number(event.ref);
  const usable = typeof issue === 'string' || Number.isSafeInteger(issue);
  // The number 6 of any other source would be the folder and the branch of GitHub's issue 6.
  if (!usable || eventKey(beganWith(issue)) !== eventKey(event)) {
    throw new IssueRefusedError(`issue ${event.ref} is neither from GitHub nor from Jira`);
  }
  return issue;
}

const folded = (title: string): string =>
  title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** An open job about something of the same title: the same work may have come in twice. */
async function twinOf({ title }: Issue, command: FactoryCommand): Promise<string | undefined> {
  const folder = new JobFolder(command.root);
  const wanted = folded(title);
  for (const { id, status } of await command.spine.list()) {
    if (status === 'done' || status === 'rejected') continue;
    const theirs = issueTitle((await folder.read(id, 'issue.md')) ?? '');
    if (wanted !== '' && theirs !== undefined && folded(theirs) === wanted) return id;
  }
  return undefined;
}

/** The job for a text that may start one; later edits at the source never reach it. */
async function begin(event: InboundEvent, text: string, command: FactoryCommand): Promise<Job> {
  const folder = new JobFolder(command.root);
  await assertNothingRuns(command.spine, folder);
  const job = await command.spine.create(issueOf(event));
  await folder.write(job.id, 'issue.md', text);
  return job;
}

/** Says when the same work may have come in twice; the person decides. */
async function tellTwin(issue: Issue, command: FactoryCommand): Promise<void> {
  const twin = await twinOf(issue, command);
  if (twin !== undefined) command.out(`${twin}, still open, has the same title.`);
}

/**
 * A job from Jira. The source vouches for no author, so the person reads the text agents will
 * get, with everything in it that would not show, and starts the job with their yes (ADR-0066).
 */
async function createFromTicket(ref: string, command: FactoryCommand): Promise<Job | undefined> {
  const { spine, wiring, out } = command;
  needsPerson(command, 'create for a Jira ticket');
  const id = jobIdFor(ref);
  if ((await spine.list()).some((job) => job.id === id)) throw new JobExistsError(id);
  const source = await jiraTickets(command);
  const issue = await readIssue(source, ref, wiring.signal);
  const text = issueFile(issue);
  out(`Read ${ref} to its end: agents will work from it, and anyone who can edit it may have`);
  out('written it. What they make of it, the approved spec too, goes into the pull request.');
  (wiring.show ?? out)(readable(text));
  await tellTwin(issue, command);
  if (!(await wiring.confirm(`Start a job from ${ref} as you just read it? [y/N] `))) {
    out('No job was started.');
    return undefined;
  }
  const job = await begin({ source: source.name, ref }, text, command);
  try {
    await rememberTicket(command, job, issue);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    out(`The job has started, but its ticket will not follow it: ${error.message}`);
  }
  return job;
}

/**
 * `create <issue>`: a number is an issue of GitHub, open, labelled `factory` and opened by a
 * writer; a key is a ticket of the project's Jira. Undefined when the person said no.
 */
export async function createFromIssue(
  ref: IssueRef,
  command: FactoryCommand,
): Promise<Job | undefined> {
  if (typeof ref === 'string') return createFromTicket(ref, command);
  const source = await command.wiring.issues(command.root);
  const event = { source: source.name, ref: String(ref) };
  const issue = await admitIssue(source, event.ref, command.wiring.signal);
  await tellTwin(issue, command);
  return begin(event, issueFile(issue), command);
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
    issueOf(event);
    const issue = await admitIssue(watch.source, event.ref, command.wiring.signal);
    const twin = await twinOf(issue, command);
    if (twin !== undefined) {
      throw new IssueRefusedError(
        `${twin}, still open, has the same title; if it is other work, start it with create`,
      );
    }
    return await begin(event, issueFile(issue), command);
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
