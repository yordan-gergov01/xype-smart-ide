import type { InboundReport } from '#spine/inbound.ts';
import type { JiraAccount } from '#spine/jira-api.ts';

export const FAKE_SITE = 'https://acme.atlassian.net';
const CLOUD = '11111111-2222-4333-8444-555555555555';
const GATEWAY = `https://api.atlassian.com/ex/jira/${CLOUD}`;
export const FAKE_ACCOUNT: JiraAccount = { email: 'dev@example.com', token: 'sample-token' };

/** A person can be created with any account; `creator` of a ticket is the account's id. */
interface FakeOptions {
  readonly project?: string;
  /** `scoped` works at the gateway only, `classic` at the site only, as Atlassian's do. */
  readonly token?: 'scoped' | 'classic';
}

export interface FakeCall {
  readonly url: string;
  readonly signed: boolean;
  readonly init: RequestInit;
}

/** A Jira Cloud of one project behind `fetch`, in the shapes of its REST API 2. */
export class FakeJira {
  readonly calls: FakeCall[] = [];
  /** Answers every signed question with this instead. */
  refuses: (() => Response) | undefined;
  offline = false;
  /** Old names of tickets that were moved, with the new ones. */
  readonly moved = new Map<string, string>();
  /** What Jira's edge answers when it is asked for the site's id. */
  edge: (() => Response) | undefined;
  readonly #tickets: InboundReport[];
  readonly #project: string;
  readonly #base: string;

  constructor(tickets: readonly InboundReport[], options: FakeOptions = {}) {
    this.#tickets = [...tickets];
    this.#project = options.project ?? 'ABC';
    this.#base = options.token === 'classic' ? FAKE_SITE : GATEWAY;
  }

  /** Someone edits a ticket. */
  edit(ref: string, change: Partial<InboundReport>): void {
    const at = this.#tickets.findIndex((ticket) => ticket.ref === ref);
    const old = this.#tickets[at];
    if (old !== undefined) this.#tickets[at] = { ...old, ...change };
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    await Promise.resolve();
    const url = input instanceof Request ? input.url : String(input);
    const sent = new Headers(init.headers).get('authorization');
    this.calls.push({ url, signed: sent !== null, init });
    init.signal?.throwIfAborted();
    if (this.offline) throw new TypeError(`fetch failed for ${url}`);
    if (url === `${FAKE_SITE}/_edge/tenant_info`) {
      return this.edge?.() ?? Response.json({ cloudId: CLOUD });
    }
    if (!this.#lets(sent, url)) return new Response('{"message":"Unauthorized"}', { status: 401 });
    if (this.refuses !== undefined) return this.refuses();
    return this.#answer(url.slice(`${this.#base}/rest/api/2`.length), init);
  };

  #lets(sent: string | null, url: string): boolean {
    const { email, token } = FAKE_ACCOUNT;
    const right = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
    return sent === right && url.startsWith(`${this.#base}/rest/api/2/`);
  }

  #answer(path: string, init: RequestInit): Response {
    if (path === `/project/${this.#project}`) return Response.json({ key: this.#project });
    if (path === '/search/jql' && init.method === 'POST') return this.#search(init.body);
    const ref = /^\/issue\/([A-Z0-9_-]+)\?fields=/.exec(path)?.[1];
    const now = this.moved.get(ref ?? '') ?? ref;
    const found = this.#tickets.find((ticket) => ticket.ref === now);
    if (found !== undefined) return Response.json(shape(found));
    return Response.json({ errorMessages: ['Issue does not exist'] }, { status: 404 });
  }

  /** Understands the one question the factory asks. */
  #search(body: unknown): Response {
    const { jql, fields, maxResults, nextPageToken } = JSON.parse(String(body)) as {
      jql: string;
      fields: string[];
      maxResults: number;
      nextPageToken?: string;
    };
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
