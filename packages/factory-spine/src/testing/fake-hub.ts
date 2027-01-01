import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { HubEvent } from '#spine/hub-events.ts';

export const CLIENT_ID = 'xc_0123456789abcdef';
export const CLIENT_SECRET = `xcs_${'s'.repeat(43)}`;

type Reply = (response: ServerResponse) => void;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Reply => {
  return (response) => {
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  };
};

async function textOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/** The hub's routes the spine uses, on this machine, as docs/interfaces.md has them. */
export class FakeHub {
  readonly stored: HubEvent[] = [];
  /** The number of the newest change of a ticket, as a webhook told it. */
  readonly changes = new Map<string, number>();
  logins = 0;
  /** Replaces every answer but the one to a sign-in, as a proxy or a broken hub would. */
  instead: Reply | undefined;
  /** Seconds the next tokens live. */
  lifetime = 900;
  readonly #tokens = new Set<string>();
  readonly #server = createServer((request, response) => {
    void this.#answer(request).then((reply) => {
      reply(response);
    });
  });

  static readonly reply = json;
  /** What a proxy in between answers by itself. */
  static page(status: number, headers: Record<string, string> = {}): Reply {
    return (response) => {
      response.writeHead(status, { 'content-type': 'text/html', ...headers });
      response.end('<html></html>');
    };
  }

  async start(): Promise<string> {
    await new Promise<void>((done) => this.#server.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${String((this.#server.address() as AddressInfo).port)}`;
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((done) => this.#server.close(done));
  }

  /** As after a change of the hub's signing keys. */
  forgetTokens(): void {
    this.#tokens.clear();
  }

  async #answer(request: IncomingMessage): Promise<Reply> {
    const body = JSON.parse((await textOf(request)) || '{}') as Record<string, unknown>;
    if (request.url === '/api/v1/auth/token') return this.#login(body);
    if (this.instead !== undefined) return this.instead;
    const token = (request.headers.authorization ?? '').replace('Bearer ', '');
    if (!this.#tokens.has(token)) return json(401, { error: 'invalid_token' });
    if (request.method === 'GET') return this.#changesOf(request.url ?? '');
    const events = body.events as HubEvent[];
    if (events.some((event) => event.job.issue === 0))
      return json(422, { error: 'invalid_request' });
    const known = new Set(this.stored.map((event) => event.event_id));
    const fresh = events.filter((event) => !known.has(event.event_id));
    this.stored.push(...fresh);
    return json(200, { accepted: fresh.length, ignored: events.length - fresh.length });
  }

  #changesOf(path: string): Reply {
    const refs = new URL(path, 'http://hub').searchParams.getAll('key');
    if (refs.length === 0 || refs.length > 50) return json(422, { error: 'invalid_request' });
    const changes = [...this.changes].filter(([ref]) => refs.includes(ref));
    return json(200, {
      changes: changes.map(([key, number]) => ({ key, kind: 'changed', number })),
    });
  }

  #login(body: Record<string, unknown>): Reply {
    this.logins += 1;
    if (body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) {
      return json(401, { error: 'invalid_credentials' });
    }
    const token = `token.${String(this.logins)}`;
    this.#tokens.add(token);
    return json(200, { access_token: token, refresh_token: 'xrt_x', expires_in: this.lifetime });
  }
}
