import { HUB, JIRA } from 'xype-config';

import { needsPerson } from '#spine/cli-agent.ts';
import { repositoryOf } from '#spine/cli-hub.ts';
import { jiraAtWork, jiraTickets } from '#spine/cli-jira.ts';
import type { FactoryCommand } from '#spine/cli-run.ts';
import { parsePull, PULL_FILE, type OpenedPull } from '#spine/code-host.ts';
import { FactoryError, JobLockedError, SourceBusyError } from '#spine/errors.ts';
import { codeOf } from '#spine/fs-paths.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { NO_OBSERVER, type JobObserver } from '#spine/job-observer.ts';
import type { Job } from '#spine/job.ts';
import { isOver, TicketFollower, viewDigest, type Followed } from '#spine/ticket-follower.ts';
import { TicketBusyError, TicketMemory } from '#spine/ticket-memory.ts';
import { ticketView } from '#spine/ticket-text.ts';

/** The pull request of this project only: the file could name any address. */
function ownPull(text: string | undefined, repository: string | undefined): OpenedPull | undefined {
  if (text === undefined || repository === undefined) return undefined;
  const pull = parsePull(text);
  const own = `https://github.com/${repository}/pull/${String(pull.number)}`.toLowerCase();
  return pull.url.toLowerCase() === own ? pull : undefined;
}

type News = ReadonlyMap<string, number>;
const NO_NEWS: News = new Map();

/** What Jira told the hub about the tickets of open jobs started here; nothing when the hub is not there. */
async function newsFor(
  { root, spine, wiring }: FactoryCommand,
  memory: TicketMemory,
): Promise<News> {
  const { hub } = wiring;
  if (hub === undefined || 'problem' in hub) return NO_NEWS;
  const refs: string[] = [];
  for (const job of await spine.list()) {
    if (typeof job.issue !== 'string' || isOver(job)) continue;
    if ((await memory.read(job)) !== undefined) refs.push(job.issue);
  }
  // The hub hears nothing of a project that is not reported to it, keys of tickets neither.
  if (refs.length === 0 || (await repositoryOf(root)) === undefined) return NO_NEWS;
  const signal = AbortSignal.any([wiring.signal, AbortSignal.timeout(HUB.newsMs)]);
  return (await hub.news.latest(refs, signal)) ?? NO_NEWS;
}

/** Looks at one job as it is now; undefined when it was not started by a person here. */
type Look = (id: string) => Promise<Followed | undefined>;

async function looker(
  { root, spine }: FactoryCommand,
  memory: TicketMemory,
  news: News,
): Promise<Look> {
  const [folder, repository] = [new JobFolder(root), await repositoryOf(root)];
  return async (id) => {
    const job = await spine.get(id);
    const known = await memory.read(job);
    if (known === undefined) return undefined;
    const pull = ownPull(await folder.read(id, PULL_FILE), repository);
    const evidence = await folder.read(id, 'evidence.md');
    const view = ticketView(job, { mark: known.mark, repository, pull, evidence });
    const number = isOver(job) ? undefined : news.get(String(job.issue));
    return { job, known, view, told: number === known.told ? undefined : number };
  };
}

const isAbout = ({ id, issue }: Job, named: string | undefined): boolean =>
  named !== undefined && (id === named || issue === named.toUpperCase());

interface How {
  /** The job the command was about: its ticket is looked at even when there is no news. */
  readonly named?: string | undefined;
  /** Also writes again what was refused or should stand there, for the person who asks. */
  readonly again?: boolean;
  /** Hears when Jira gives no answer. */
  readonly observer?: JobObserver;
}

const isDue = ({ job, known, view, told }: Followed, { named, again = false }: How): boolean => {
  if (told !== undefined || known.shown !== viewDigest(view)) return true;
  return (again && (!isOver(job) || known.refused === true)) || isAbout(job, named);
};

/** The jobs whose ticket has something to be told or looked at. */
async function jobsDue(
  { spine }: FactoryCommand,
  look: Look,
  how: How,
): Promise<readonly Followed[]> {
  const due: Followed[] = [];
  for (const { id, issue } of await spine.list()) {
    const at = typeof issue === 'number' ? undefined : await look(id);
    if (at !== undefined && isDue(at, how)) due.push(at);
  }
  return due;
}

type AtWork = NonNullable<Awaited<ReturnType<typeof jiraAtWork>>>;

/** Without a yes to writing only the ticket a command was about is looked at. */
const concerns = (
  at: AtWork,
  { named, again = false }: How,
  { job, known, told }: Followed,
): boolean =>
  known.site === at.site &&
  (at.board !== undefined || again || told !== undefined || isOver(job) || isAbout(job, named));

/** One ticket after the other; false when something is left to do. */
async function followAll(
  { wiring, clock, out }: FactoryCommand,
  observer: JobObserver,
  tickets: readonly Followed[],
  followed: (job: Job, say: (line: string) => void, signal: AbortSignal) => Promise<boolean>,
): Promise<boolean> {
  const signal = AbortSignal.any([wiring.signal, AbortSignal.timeout(JIRA.syncMs)]);
  let whole = true;
  for (const [done, { job }] of tickets.entries()) {
    const say = (line: string): void => {
      out(`${String(job.issue)} in Jira: ${line}`);
    };
    try {
      whole = (await followed(job, say, signal)) && whole;
    } catch (error) {
      if (!(error instanceof SourceBusyError) && !(error instanceof TicketBusyError)) throw error;
      whole = false;
      say(`${error.message}. The next command tries again.`);
      if (error instanceof TicketBusyError) continue;
      // A person who stops the command is no trouble of Jira's.
      if (!wiring.signal.aborted) await observer.troubled(job, 'tracker', clock.now());
      // Jira would be as busy for the others.
      const left = tickets.length - done - 1;
      if (left > 0) out(`Left for later in Jira: ${String(left)} more.`);
      break;
    }
  }
  return whole;
}

/** Brings the tickets in step; false when something is left to do. */
async function bringInStep(command: FactoryCommand, how: How): Promise<boolean> {
  const { root, spine, wiring, out } = command;
  if (!(await spine.list()).some(({ issue }) => typeof issue === 'string')) return true;
  const memory = await TicketMemory.open(wiring.xypeHome, root);
  // Who asks for all of it needs no hint.
  const news = how.again === true ? NO_NEWS : await newsFor(command, memory);
  const look = await looker(command, memory, news);
  const due = await jobsDue(command, look, how);
  const at = due.length === 0 ? undefined : await jiraAtWork(command);
  if (at === undefined) return true;
  if (at.otherStates) {
    out('Jira: the statuses in .factory/config.json are not the ones you agreed to, so no ticket');
    out('is moved. Run connect-jira to look at them.');
  }
  const tickets = due.filter((one) => concerns(at, how, one));
  return followAll(command, how.observer ?? NO_OBSERVER, tickets, (job, say, signal) =>
    new TicketFollower({ ...at, memory, say, signal }).follow(
      job.id,
      () => look(job.id),
      how.again === true,
    ),
  );
}

/**
 * After a command that may have moved jobs: their tickets follow. The job is on disk and done
 * with by now; nothing that goes wrong here changes it, or how the command ends.
 */
export async function followTickets(
  command: FactoryCommand,
  named: string | undefined,
  observer: JobObserver,
): Promise<void> {
  const { wiring, interactive, out } = command;
  if (wiring.jira === undefined || !interactive || wiring.signal.aborted) return;
  try {
    await bringInStep(command, { named, observer });
  } catch (error) {
    // A file that a scanner holds; its error could name a folder of the person's.
    if (codeOf(error) !== undefined) {
      out('Jira was not brought up to date: a file of the project could not be read.');
      return;
    }
    if (!(error instanceof FactoryError)) throw error;
    // The command that runs brings them in step when it ends.
    if (!(error instanceof JobLockedError))
      out(`Jira was not brought up to date: ${error.message}`);
  }
}

/** `jira-sync`: the same now, for the person who asks. */
export async function syncTickets(command: FactoryCommand): Promise<number> {
  needsPerson(command, 'jira-sync');
  // Says what is missing: the project's Jira, or the person's sign-in.
  await jiraTickets(command);
  const whole = await bringInStep(command, { again: true });
  command.out(whole ? 'Nothing is left to do in Jira.' : 'Something is left to do in Jira.');
  return whole ? 0 : 1;
}
