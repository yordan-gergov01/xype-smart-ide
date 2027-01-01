import { JIRA } from 'xype-config';

import { InboundSourceError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import { JiraApi, type JiraOptions } from '#spine/jira-api.ts';
import { bad, list, record, ticketOf, words } from '#spine/jira-shapes.ts';
import {
  isFactoryComment,
  shownMark,
  type OwnComment,
  type StatusChange,
  type TicketBoard,
  type TicketLink,
  type TicketState,
  type TicketStatus,
} from '#spine/tracker.ts';

/** Projects of teams. In any other kind a customer may see what is written (ADR-0067). */
const OF_TEAMS: ReadonlySet<unknown> = new Set(['software', 'business']);

/** A form somebody would have to fill in first. */
function asksMore(fields: unknown): boolean {
  if (!isRecord(fields)) return false;
  return Object.values(fields).some(
    (field) => isRecord(field) && field.required === true && field.hasDefaultValue !== true,
  );
}

/** One project of a Jira Cloud site, written to as the person whose token it is. */
export class JiraBoard implements TicketBoard {
  readonly #api: JiraApi;
  readonly #project: string;

  constructor(options: JiraOptions) {
    this.#api = new JiraApi(options);
    this.#project = options.place.project;
  }

  async closed(signal: AbortSignal): Promise<string | undefined> {
    const project = record(
      await this.#api.again(() => this.#api.json(`/project/${this.#project}`, signal), signal),
    );
    return OF_TEAMS.has(project.projectTypeKey)
      ? undefined
      : 'customers may see what stands in tickets of this kind of project';
  }

  async statuses(signal: AbortSignal): Promise<readonly TicketStatus[]> {
    const types = list(await this.#api.json(`/project/${this.#project}/statuses`, signal));
    const found = new Map<string, TicketStatus>();
    for (const type of types) {
      for (const status of list(record(type).statuses)) {
        const { id, name } = record(status);
        found.set(words(id), { id: words(id), name: words(name) });
      }
    }
    return [...found.values()];
  }

  state(ref: string, signal: AbortSignal): Promise<TicketState> {
    return this.#api.again(() => this.#state(ref, signal), signal);
  }

  /** Jira answers for a ticket under its old key too, wherever it was moved. */
  async #state(ref: string, signal: AbortSignal): Promise<TicketState> {
    const { key, fields } = record(
      await this.#api.json(`${this.#ticket(ref)}?fields=status`, signal),
    );
    if (key !== ref) throw new InboundSourceError('the ticket has another key now');
    const { id, name, statusCategory } = record(record(fields).status);
    const waits = record(statusCategory).key === 'new';
    return { id: words(id), name: words(name), waits };
  }

  move(
    ref: string,
    { from, to }: StatusChange,
    signal: AbortSignal,
  ): Promise<'done' | 'elsewhere' | 'no-way'> {
    return this.#api.again(async () => {
      const now = (await this.#state(ref, signal)).id;
      if (now === to) return 'done';
      if (now !== from) return 'elsewhere';
      const path = `${this.#ticket(ref)}/transitions`;
      const answer = record(await this.#api.json(`${path}?expand=transitions.fields`, signal));
      const way = list(answer.transitions)
        .map(record)
        .find(
          (one) =>
            isRecord(one.to) &&
            one.to.id === to &&
            one.isAvailable !== false &&
            !asksMore(one.fields),
        );
      if (way === undefined) return 'no-way';
      await this.#api.send('POST', path, { transition: { id: words(way.id) } }, signal);
      return 'done';
    }, signal);
  }

  comment(ref: string, own: OwnComment, text: string, signal: AbortSignal): Promise<string> {
    return this.#api.again(async () => {
      await this.#state(ref, signal);
      const path = `${this.#ticket(ref)}/comment`;
      const there = await this.#ownComment(path, own, signal);
      if (there !== undefined) {
        await this.#api.send('PUT', `${path}/${there}`, { body: text }, signal);
        return there;
      }
      await this.#api.send('POST', path, { body: text }, signal);
      const written = await this.#ownComment(path, own, signal);
      return written ?? bad();
    }, signal);
  }

  /**
   * By its id, or while that is not known the oldest whole comment with the mark: somebody can
   * only copy the mark once it stands there. Read from the newest, since the job's comment is
   * younger than most of an old ticket.
   */
  async #ownComment(
    path: string,
    { mark, id }: OwnComment,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    let own: string | undefined;
    let seen = 0;
    for (let page = 0; page < JIRA.maxCommentPages; page += 1) {
      const from = `startAt=${String(seen)}&maxResults=${String(JIRA.commentsPerPage)}`;
      const answer = record(await this.#api.json(`${path}?${from}&orderBy=-created`, signal));
      const comments = list(answer.comments).map(record);
      if (id !== undefined && comments.some((comment) => comment.id === id)) return id;
      const marked = comments.findLast(
        ({ body }) => isFactoryComment(words(body)) && words(body).includes(shownMark(mark)),
      );
      if (marked !== undefined) own = numeric(marked.id);
      seen += comments.length;
      if (typeof answer.total !== 'number') return bad();
      if (comments.length === 0 || seen >= answer.total) return own;
    }
    if (own !== undefined) return own;
    // A second one could stand further back.
    throw new InboundSourceError('the ticket has too many comments to look through');
  }

  attach(ref: string, name: string, text: string, signal: AbortSignal): Promise<void> {
    return this.#api.again(async () => {
      await this.#state(ref, signal);
      const path = this.#ticket(ref);
      const { fields } = record(await this.#api.json(`${path}?fields=attachment`, signal));
      const there = list(record(fields).attachment)
        .map(record)
        .find(({ filename }) => filename === name);
      if (there !== undefined) {
        if (there.size === Buffer.byteLength(text)) return;
        throw new InboundSourceError('another file has the name of the evidence');
      }
      const form = new FormData();
      form.append('file', new Blob([text], { type: 'text/markdown' }), name);
      await this.#api.send('POST', `${path}/attachments`, form, signal);
    }, signal);
  }

  /** Jira itself replaces the link with the same `globalId`. */
  link(
    ref: string,
    mark: string,
    { url, title, done }: TicketLink,
    signal: AbortSignal,
  ): Promise<void> {
    const link = {
      globalId: shownMark(mark),
      application: { type: 'xype-factory', name: 'XYPE Factory' },
      relationship: 'pull request',
      object: { url, title, status: { resolved: done } },
    };
    const path = `${this.#ticket(ref)}/remotelink`;
    return this.#api.again(async () => {
      await this.#state(ref, signal);
      await this.#api.send('POST', path, link, signal);
    }, signal);
  }

  #ticket(ref: string): string {
    return `/issue/${ticketOf(this.#project, ref)}`;
  }
}

/** It goes into an address. */
function numeric(id: unknown): string {
  return typeof id === 'string' && /^[0-9]{1,20}$/.test(id) ? id : bad();
}
