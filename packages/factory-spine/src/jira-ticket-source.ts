import { INBOUND, JIRA, JOBS, TRIAGE } from 'xype-config';

import { isRecord } from '#spine/fields.ts';
import type {
  InboundEvent,
  InboundReport,
  Remark,
  TicketSource,
  UnsortedReports,
  WaitingTicket,
} from '#spine/inbound.ts';
import { JiraApi, type JiraOptions } from '#spine/jira-api.ts';
import { bad, list, record, ticketOf, words } from '#spine/jira-shapes.ts';
import { isFactoryComment } from '#spine/tracker.ts';

const READ = [
  'summary',
  'description',
  'status',
  'labels',
  'creator',
  'priority',
  'issuetype',
  'issuelinks',
  'attachment',
];

/** The name of a priority or a type; a site can do without either. */
function named(value: unknown): string | undefined {
  return isRecord(value) && typeof value.name === 'string' ? value.name : undefined;
}

/** The ticket this one was marked to be a duplicate of, by Jira's own kind of link. */
function duplicateOf(links: unknown): string | undefined {
  if (!Array.isArray(links)) return undefined;
  for (const link of links as readonly unknown[]) {
    if (!isRecord(link) || !isRecord(link.type) || !isRecord(link.outwardIssue)) continue;
    if (link.type.name === 'Duplicate') return words(link.outwardIssue.key);
  }
  return undefined;
}

/** What people said, the newest that fit, and how much was left out. */
type Remarks = Required<Pick<InboundReport, 'remarks' | 'remarksLeft'>>;

/**
 * Whole comments from the newest back, as many as fit. One that only some people may see is
 * left out: what agents make of it becomes as public as the repository.
 */
function remarksOf(answer: unknown): Remarks {
  const { comments, total } = record(answer);
  if (typeof total !== 'number') return bad();
  const all = list(comments).map(record);
  const own = all.filter(({ body }) => isFactoryComment(words(body))).length;
  const remarks: Remark[] = [];
  let room: number = INBOUND.maxRemarks;
  for (const { body, created, visibility, jsdPublic } of all) {
    const text = words(body);
    // A note among the agents of a service project is marked in a way of its own.
    const forSome = visibility !== undefined || jsdPublic === false;
    if (isFactoryComment(text) || forSome) continue;
    if (text.length > room) break;
    room -= text.length;
    remarks.unshift({ on: words(created).slice(0, 10), text });
  }
  return { remarks, remarksLeft: Math.max(0, total - own - remarks.length) };
}

/** Names only: what is in them is for a person, and for the refinement agent later. */
const namesOf = (attachments: unknown): readonly string[] =>
  list(attachments ?? [])
    .map((file) => words(record(file).filename))
    .filter((name) => !name.startsWith(JIRA.evidenceName));

/**
 * One project of a Jira Cloud site, read as the person whose token it is. Jira does not tell
 * an ordinary member who else can edit a ticket, so this source vouches for no author: the
 * person who starts the job reads the text (ADR-0066).
 */
export class JiraTicketSource implements TicketSource {
  readonly name = JIRA.source;
  readonly #api: JiraApi;
  readonly #site: string;
  readonly #project: string;

  constructor(options: JiraOptions) {
    this.#api = new JiraApi(options);
    this.#site = options.place.site;
    this.#project = options.place.project;
  }

  /**
   * The open tickets with the factory's label, the most important first, then the oldest.
   * All pages up to a limit: finished work stays open in Jira until somebody closes it, and
   * must not hide what comes after it.
   */
  async tickets(signal: AbortSignal): Promise<readonly WaitingTicket[]> {
    const found: WaitingTicket[] = [];
    let next: unknown;
    for (let page = 0; page < JIRA.maxPages; page += 1) {
      const { issues, nextPageToken } = record(await this.#page(next, signal));
      if (!Array.isArray(issues)) return bad();
      found.push(...issues.map((issue: unknown) => this.#ticket(issue)));
      if (typeof nextPageToken !== 'string') break;
      next = nextPageToken;
    }
    return found;
  }

  #page(next: unknown, signal: AbortSignal): Promise<unknown> {
    const jql =
      `project = "${this.#project}" AND labels = "${JOBS.label}" AND statusCategory != Done ` +
      'ORDER BY priority DESC, created ASC';
    return this.#api.json('/search/jql', signal, {
      jql,
      fields: ['summary', 'priority'],
      maxResults: JIRA.ticketsPerPage,
      ...(next !== undefined && { nextPageToken: next }),
    });
  }

  #ticket(issue: unknown): WaitingTicket {
    const { key, fields } = record(issue);
    const { summary, priority } = record(fields);
    const level = named(priority);
    const ticket = { ref: this.#own(words(key)), title: words(summary) };
    return level === undefined ? ticket : { ...ticket, priority: level };
  }

  async waiting(signal: AbortSignal): Promise<readonly InboundEvent[]> {
    return (await this.tickets(signal)).map(({ ref }) => ({ source: this.name, ref }));
  }

  async unsorted(signal: AbortSignal): Promise<UnsortedReports> {
    const found = await this.#api.json('/search/jql', signal, {
      // A ticket without any label matches no `!=`.
      jql:
        `project = "${this.#project}" AND (labels IS EMPTY OR labels != "${JOBS.label}") ` +
        'AND statusCategory != Done ORDER BY updated DESC',
      fields: ['updated', 'labels'],
      maxResults: TRIAGE.maxListed,
    });
    const { issues, nextPageToken } = record(found);
    const reports = list(issues).flatMap((issue) => {
      const { key, fields } = record(issue);
      const { updated, labels } = record(fields);
      // `!=` also finds a ticket that has another label next to the factory's.
      if (list(labels).includes(JOBS.label)) return [];
      return [{ ref: this.#own(words(key)), changed: words(updated) }];
    });
    return { reports, complete: typeof nextPageToken !== 'string' };
  }

  read(ref: string, signal: AbortSignal): Promise<InboundReport> {
    return this.#api.again(() => this.#read(ref, signal), signal);
  }

  async #read(ref: string, signal: AbortSignal): Promise<InboundReport> {
    const path = `/issue/${this.#own(ref)}`;
    const ticket = await this.#api.json(`${path}?fields=${READ.join(',')}`, signal);
    const { key, fields } = record(ticket);
    // A moved ticket comes back under its new name; whoever asks compares the two.
    const name = words(key);
    const all = record(fields);
    const type = named(all.issuetype);
    const priority = named(all.priority);
    const duplicate = duplicateOf(all.issuelinks);
    const newest = `maxResults=${String(JIRA.commentsPerPage)}&orderBy=-created`;
    const remarks = remarksOf(await this.#api.json(`${path}/comment?${newest}`, signal));
    return {
      ref: name,
      title: words(all.summary),
      body: all.description === null ? '' : words(all.description),
      url: `${this.#site}/browse/${name}`,
      open: record(record(all.status).statusCategory).key !== 'done',
      labels: list(all.labels).map(words),
      author: isRecord(all.creator) ? words(all.creator.accountId) : '',
      ...remarks,
      attachments: namesOf(all.attachment),
      ...(type !== undefined && { type }),
      ...(priority !== undefined && { priority }),
      ...(duplicate !== undefined && { duplicateOf: duplicate }),
    };
  }

  /** Never: Jira tells an ordinary member nothing about the rights of others. */
  mayStart(): Promise<boolean> {
    return Promise.resolve(false);
  }

  async check(signal: AbortSignal): Promise<{ readonly limited: boolean }> {
    await this.#api.json(`/project/${this.#project}`, signal);
    return { limited: await this.#api.hasScopes() };
  }

  #own(ref: string): string {
    return ticketOf(this.#project, ref);
  }
}
