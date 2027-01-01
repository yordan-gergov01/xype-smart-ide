import type { InboundReport } from '#spine/inbound.ts';

/** The statuses of the fake's project, with Jira's own three kinds. */
export const FAKE_STATUSES = [
  { id: '1', name: 'To Do', kind: 'new' },
  { id: '3', name: 'In Progress', kind: 'indeterminate' },
  { id: '4', name: 'In Review', kind: 'indeterminate' },
  { id: '5', name: 'Done', kind: 'done' },
] as const;

export interface FakeComment {
  readonly id: string;
  body: string;
  readonly created: string;
  readonly jsdPublic?: boolean;
  readonly visibility?: { readonly type: string; readonly value: string };
}

/** What people and the factory left at one ticket. */
export class FakeBoard {
  status: string;
  readonly comments: FakeComment[] = [];
  readonly files: { filename: string; text: string; size: number }[] = [];
  /** By `globalId`, as Jira keeps them. */
  readonly links = new Map<string, unknown>();
  /** Every status it was moved to. */
  readonly moves: string[] = [];
  /** Statuses nobody can reach from here, and those that ask for a form. */
  readonly shut = new Set<string>();
  readonly forms = new Set<string>();
  #count = 0;

  constructor(ticket: InboundReport) {
    this.status = ticket.open ? '1' : '5';
  }

  say(body: string, more: Partial<FakeComment> = {}): void {
    this.#count += 1;
    const created = `2026-12-${String(Math.min(9 + this.#count, 28))}T10:00:00.000+0000`;
    this.comments.push({ id: String(10_000 + this.#count), body, created, ...more });
  }

  statusShape(): unknown {
    const now = FAKE_STATUSES.find(({ id }) => id === this.status) ?? FAKE_STATUSES[0];
    return { id: now.id, name: now.name, statusCategory: { key: now.kind } };
  }

  /** Answers what lies below `/issue/<key>`. */
  async answer(path: string, init: RequestInit): Promise<Response> {
    const url = new URL(path, 'https://fake.invalid');
    const writes = init.method === 'POST' || init.method === 'PUT';
    switch (url.pathname) {
      case '/transitions':
        return writes ? this.#move(init) : this.#ways();
      case '/comment':
        return writes ? this.#add(init) : this.#page(url.searchParams);
      case '/attachments':
        return this.#attach(init);
      case '/remotelink':
        return this.#link(bodyOf(init));
      default:
        return this.#change(url.pathname, init);
    }
  }

  #add(init: RequestInit): Response {
    this.say(bodyOf(init).body as string);
    return Response.json(this.comments.at(-1), { status: 201 });
  }

  #change(path: string, init: RequestInit): Response {
    const own = this.comments.find(({ id }) => path === `/comment/${id}`);
    if (own === undefined || init.method !== 'PUT') return new Response('{}', { status: 404 });
    own.body = bodyOf(init).body as string;
    return Response.json(own);
  }

  #link(link: Record<string, unknown>): Response {
    const known = this.links.has(link.globalId as string);
    this.links.set(link.globalId as string, link);
    return Response.json({ id: 10_000 }, { status: known ? 200 : 201 });
  }

  #ways(): Response {
    const transitions = FAKE_STATUSES.filter(({ id }) => !this.shut.has(id)).map((to) => ({
      id: `2${to.id}`,
      name: `To ${to.name}`,
      isAvailable: true,
      fields: this.forms.has(to.id)
        ? { resolution: { required: true, hasDefaultValue: false } }
        : {},
      to: { id: to.id, name: to.name },
    }));
    return Response.json({ transitions });
  }

  #move(init: RequestInit): Response {
    const { transition } = bodyOf(init) as { transition: { id: string } };
    this.status = transition.id.slice(1);
    this.moves.push(this.status);
    return new Response(null, { status: 204 });
  }

  #page(asked: URLSearchParams): Response {
    const from = Number(asked.get('startAt') ?? 0);
    const newest = this.comments.toReversed();
    const comments = newest.slice(from, from + Number(asked.get('maxResults')));
    if (asked.get('orderBy') !== '-created') return new Response('{}', { status: 400 });
    return Response.json({ startAt: from, total: newest.length, comments });
  }

  async #attach(init: RequestInit): Promise<Response> {
    const file = init.body instanceof FormData ? init.body.get('file') : null;
    const allowed = new Headers(init.headers).get('x-atlassian-token') === 'no-check';
    if (!allowed || !(file instanceof File)) return new Response('{}', { status: 403 });
    this.files.push({ filename: file.name, text: await file.text(), size: file.size });
    return Response.json([{ filename: file.name }]);
  }
}

const bodyOf = (init: RequestInit): Record<string, unknown> =>
  JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Record<string, unknown>;
