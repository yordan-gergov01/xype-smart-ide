import type { InboundReport } from '#spine/inbound.ts';
import type { JiraAccount } from '#spine/jira-api.ts';
import { FAKE_STATUSES, FakeBoard } from '#spine/testing/fake-jira-tickets.ts';

export const FAKE_SITE = 'https://acme.atlassian.net';
const CLOUD = '11111111-2222-4333-8444-555555555555';
const GATEWAY = `https://api.atlassian.com/ex/jira/${CLOUD}`;
export const FAKE_ACCOUNT: JiraAccount = { email: 'dev@example.com', token: 'sample-token' };

/** A person can be created with any account; `creator` of a ticket is the account's id. */
interface FakeOptions {
  readonly project?: string;
  /** `scoped` works at the gateway only, `classic` at the site only, as Atlassian's do. */
  readonly token?: 'scoped' | 'classic';
  readonly kind?: string;
}

export interface FakeCall {
  readonly url: string;
  readonly signed: boolean;
  readonly init: RequestInit;
}

const UNSORTED =
  'project = "ABC" AND (labels IS EMPTY OR labels != "factory") AND statusCategory != Done ' +
  'ORDER BY updated DESC';

/** A Jira Cloud of one project behind `fetch`, in the shapes of its REST API 2. */
export class FakeJira {
  readonly calls: FakeCall[] = [];
  /** Answers every signed question with this instead. */
  refuses: (() => Response) | undefined;
  offline = false;
  /** When every ticket was changed last. */
  updated = '2026-12-30T10:00:00.000+0000';
  /** Old names of tickets that were moved, with the new ones. */
  readonly moved = new Map<string, string>();
  /** What Jira's edge answers when it is asked for the site's id. */
  edge: (() => Response) | undefined;
  /** So many of the next signed questions are told to wait. */
  busy = 0;
  /** The line is cut for good right after the next move. */
  cutAfterMove = false;
  /** The token has no right to write. */
  readOnly = false;
  /** Writes, counted from 1, that are done while their answer is lost on the way. */
  readonly lost = new Set<number>();
  #writes = 0;
  readonly #boards = new Map<string, FakeBoard>();
  readonly #kind: string;
  readonly #tickets: InboundReport[];
  readonly #project: string;
  readonly #base: string;

  constructor(tickets: readonly InboundReport[], options: FakeOptions = {}) {
    this.#tickets = [...tickets];
    this.#project = options.project ?? 'ABC';
    this.#kind = options.kind ?? 'software';
    this.#base = options.token === 'classic' ? FAKE_SITE : GATEWAY;
  }

  add(ticket: InboundReport): void {
    this.#tickets.push(ticket);
  }

  /** What stands at a ticket besides its text. */
  board(ref: string): FakeBoard {
    const ticket = this.#tickets.find((one) => one.ref === ref);
    if (ticket === undefined) throw new Error(`the fake has no ticket ${ref}`);
    const board = this.#boards.get(ref) ?? new FakeBoard(ticket);
    this.#boards.set(ref, board);
    return board;
  }

  /** Someone edits a ticket. */
  edit(ref: string, change: Partial<InboundReport>): void {
    const at = this.#tickets.findIndex((ticket) => ticket.ref === ref);
    const old = this.#tickets[at];
    if (old !== undefined) this.#tickets[at] = { ...old, ...change };
    if (change.open === false) this.board(ref).status = '5';
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    await Promise.resolve();
    const url = input instanceof Request ? input.url : String(input);
    const sent = new Headers(init.headers).get('authorization');
    this.#hear({ url, signed: sent !== null, init });
    if (url === `${FAKE_SITE}/_edge/tenant_info`) {
      return this.edge?.() ?? Response.json({ cloudId: CLOUD });
    }
    if (!this.#lets(sent, url)) return new Response('{"message":"Unauthorized"}', { status: 401 });
    const not = this.#refusal();
    if (not !== undefined) return not;
    const path = url.slice(`${this.#base}/rest/api/2`.length);
    const asks = init.method === 'GET' || path === '/search/jql';
    return asks ? this.#answer(path, init) : this.#write(path, init);
  };

  #refusal(): Response | undefined {
    if (this.refuses !== undefined) return this.refuses();
    if (this.busy === 0) return undefined;
    this.busy -= 1;
    return new Response('{}', { status: 429, headers: { 'retry-after': '2' } });
  }

  async #write(path: string, init: RequestInit): Promise<Response> {
    if (this.readOnly) return new Response('{}', { status: 401 });
    const answer = await this.#answer(path, init);
    this.#writes += 1;
    if (this.cutAfterMove && path.endsWith('/transitions')) {
      [this.cutAfterMove, this.offline] = [false, true];
      throw new TypeError('the line was cut');
    }
    if (this.lost.has(this.#writes)) throw new TypeError('the line was cut');
    return answer;
  }

  #hear(call: FakeCall): void {
    this.calls.push(call);
    call.init.signal?.throwIfAborted();
    if (this.offline) throw new TypeError(`fetch failed for ${call.url}`);
  }

  #lets(sent: string | null, url: string): boolean {
    const { email, token } = FAKE_ACCOUNT;
    const right = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
    return sent === right && url.startsWith(`${this.#base}/rest/api/2/`);
  }

  #answer(path: string, init: RequestInit): Response | Promise<Response> {
    const project = `/project/${this.#project}`;
    if (path === project) {
      return Response.json({ key: this.#project, projectTypeKey: this.#kind });
    }
    if (path === `${project}/statuses`) {
      const statuses = FAKE_STATUSES.map(({ id, name }) => ({ id, name }));
      return Response.json([
        { id: '9', name: 'Task', statuses },
        { name: 'Bug', statuses },
      ]);
    }
    if (path === '/search/jql') return this.#search(init.body);
    return this.#issue(path, init);
  }

  #issue(path: string, init: RequestInit): Response | Promise<Response> {
    const [, ref, below = ''] = /^\/issue\/([A-Z0-9_-]+)(.*)$/.exec(path) ?? [];
    const now = this.moved.get(ref ?? '') ?? ref;
    const found = this.#tickets.find((ticket) => ticket.ref === now);
    if (found === undefined) {
      return Response.json({ errorMessages: ['Issue does not exist'] }, { status: 404 });
    }
    return below.startsWith('?fields=')
      ? this.#ticket(found)
      : this.board(found.ref).answer(below, init);
  }

  #ticket(found: InboundReport): Response {
    const board = this.board(found.ref);
    const answer = shape(found);
    const named = (found.attachments ?? []).map((filename) => ({ filename }));
    const more = { attachment: [...named, ...board.files], status: board.statusShape() };
    return Response.json({ ...answer, fields: { ...answer.fields, ...more } });
  }

  /** Every open ticket, as Jira's own `!=` finds those with a second label too. */
  #unsorted(fields: string[], maxResults: number): Response {
    const open = this.#tickets.filter((ticket) => ticket.open);
    const issues = open.slice(0, maxResults).map((ticket) => ({
      key: ticket.ref,
      fields: Object.fromEntries(
        Object.entries({ ...shape(ticket).fields, updated: this.updated }).filter(([name]) =>
          fields.includes(name),
        ),
      ),
    }));
    return Response.json({ issues, ...(open.length > maxResults && { nextPageToken: 'more' }) });
  }

  /** Understands the two questions the factory asks. */
  #search(body: unknown): Response {
    const { jql, fields, maxResults, nextPageToken } = JSON.parse(String(body)) as {
      jql: string;
      fields: string[];
      maxResults: number;
      nextPageToken?: string;
    };
    if (jql === UNSORTED.replace('ABC', this.#project)) return this.#unsorted(fields, maxResults);
    const wanted =
      `project = "${this.#project}" AND labels = "factory" AND statusCategory != Done ` +
      'ORDER BY priority DESC, created ASC';
    if (jql !== wanted) return Response.json({ errorMessages: ['bad JQL'] }, { status: 400 });
    const waiting = this.#tickets.filter((t) => t.open && t.labels.includes('factory'));
    const rank = ({ priority = 'Medium' }: InboundReport): number =>
      ['Highest', 'High', 'Medium', 'Low', 'Lowest'].indexOf(priority);
    // Sorting keeps the order of those with the same priority: the oldest first.
    const issues = waiting
      .sort((a, b) => rank(a) - rank(b))
      .map((ticket) => {
        const all = shape(ticket);
        const known = Object.entries(all.fields).filter(([name]) => fields.includes(name));
        return { id: '10001', key: ticket.ref, fields: Object.fromEntries(known) };
      });
    const from = Number(nextPageToken?.slice('page-'.length) ?? 0);
    const to = from + maxResults;
    // The last page has no token.
    const next = to < issues.length ? { nextPageToken: `page-${String(to)}` } : {};
    return Response.json({ issues: issues.slice(from, to), ...next });
  }
}

/** The JSON Jira answers for a ticket, with some of what the factory does not ask for. */
function shape(ticket: InboundReport): { key: string; fields: Record<string, unknown> } {
  const { priority, type = 'Bug', duplicateOf } = ticket;
  return {
    key: ticket.ref,
    fields: {
      summary: ticket.title,
      description: ticket.body === '' ? null : ticket.body,
      status: { name: 'Any', statusCategory: { key: ticket.open ? 'new' : 'done' } },
      labels: ticket.labels,
      creator: { accountId: ticket.author, accountType: 'atlassian', displayName: 'Sample' },
      priority: priority === undefined ? null : { id: '2', name: priority },
      issuetype: { name: type, subtask: false },
      issuelinks:
        duplicateOf === undefined
          ? [{ type: { name: 'Blocks' }, outwardIssue: { key: 'ABC-99' } }]
          : [{ type: { name: 'Duplicate' }, outwardIssue: { key: duplicateOf } }],
    },
  };
}
