// A small hub on loopback that speaks the wire format of docs/interfaces.md, with the real
// rules for tokens: a refresh token works once, and using it again ends the session.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { HttpHub, type HttpHubOptions } from '@/hub/http-hub.ts';
import type { EventType } from '@/hub/hub.ts';
import type { HubWorld } from './hub-contract.ts';
import { ANSWERS, SAMPLE_CREDENTIALS } from './samples.ts';

type Reply = readonly [status: number, body: unknown, headers?: Readonly<Record<string, string>>];

export class HubServer implements HubWorld {
  readonly hub: HttpHub;
  /** Method and address of every request, oldest first. */
  readonly requests: string[] = [];
  expiresIn = 900;
  /** Answers by path that replace the samples. */
  readonly replies = new Map<string, Reply>();
  /** Hangs up instead of answering a request for this path. */
  hangUpOn = '';
  /** Holds every refresh back until it resolves. */
  refreshGate: Promise<void> = Promise.resolve();
  readonly #server: Server;
  readonly #streams = new Set<ServerResponse>();
  #issued = 0;
  #access = '';
  #refresh = '';
  #down = false;
  #revoked = false;

  private constructor(server: Server, options: HttpHubOptions) {
    this.#server = server;
    const { port } = server.address() as AddressInfo;
    this.hub = new HttpHub(`http://127.0.0.1:${String(port)}/api/v1/`, options);
    server.on('request', (request, response) => void this.#handle(request, response));
  }

  static async start(options: HttpHubOptions = {}): Promise<HubServer> {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return new HubServer(server, options);
  }

  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise((done) => this.#server.close(done));
  }

  count(path: string): number {
    return this.requests.filter((request) => request.includes(path)).length;
  }

  emit(type: EventType): void {
    const sample = ANSWERS.stream.split('\n\n')[1] ?? '';
    this.write(`${sample.replace('job.transition', type)}\n\n`);
  }

  write(text: string): void {
    for (const stream of this.#streams) stream.write(text);
  }

  dropStreams(): void {
    for (const stream of this.#streams) stream.end();
    this.#streams.clear();
  }

  /** The access token stops working, as when it expires; the refresh token still does. */
  expireAccess(): void {
    this.#access = '';
  }

  revoke(): void {
    this.expireAccess();
    this.#revoked = true;
  }

  setDown(down: boolean): void {
    this.#down = down;
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { method = '', url = '' } = request;
    this.requests.push(`${method} ${url}`);
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const path = url.replace('/api/v1/', '').replace(/\?.*/, '');
    if (path === 'stream' && this.#allowed(request) && !this.#down) {
      this.#open(response);
      return;
    }
    if (path === this.hangUpOn) {
      request.socket.destroy();
      return;
    }
    const [status, body, headers] = await this.#reply(path, request, Buffer.concat(parts));
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  }

  #open(response: ServerResponse): void {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(`${ANSWERS.stream.split('\n\n')[0] ?? ''}\n\n`);
    this.#streams.add(response);
  }

  async #reply(path: string, request: IncomingMessage, body: Buffer): Promise<Reply> {
    if (this.#down) return [503, { error: 'unavailable' }];
    const replaced = this.replies.get(path);
    if (replaced !== undefined) return replaced;
    if (path.startsWith('auth/')) {
      const sent = JSON.parse(body.toString()) as Record<string, unknown>;
      return path === 'auth/token' ? this.#login(sent) : this.#rotate(sent);
    }
    if (!this.#allowed(request)) return [401, { error: 'invalid_token' }];
    // The history comes in two pages.
    const page = request.url?.includes('after=') === true ? 1 : 0;
    const answers: Readonly<Record<string, unknown>> = {
      board: ANSWERS.board,
      spending: ANSWERS.spending,
      'cycle-time': ANSWERS.cycle_time,
      evaluation: ANSWERS.evaluation,
      system: ANSWERS.system,
      'evaluation/jobs': ANSWERS.jobs_behind,
      [`jobs/${ANSWERS.job.id}`]: ANSWERS.job,
      [`jobs/${ANSWERS.job.id}/history`]: ANSWERS.history[page],
    };
    return path in answers ? [200, answers[path]] : [404, { error: 'not_found' }];
  }

  #allowed(request: IncomingMessage): boolean {
    return this.#access !== '' && request.headers.authorization === `Bearer ${this.#access}`;
  }

  #login(sent: Record<string, unknown>): Reply {
    const { clientId, clientSecret } = SAMPLE_CREDENTIALS;
    if (!/^xc_[0-9a-f]{16}$/.test(String(sent.client_id)))
      return [422, { error: 'invalid_request' }];
    if (sent.client_id !== clientId || sent.client_secret !== clientSecret) {
      return [401, { error: 'invalid_credentials' }];
    }
    this.#revoked = false;
    return this.#issue();
  }

  async #rotate(sent: Record<string, unknown>): Promise<Reply> {
    if (sent.refresh_token !== this.#refresh || this.#revoked) {
      this.revoke();
      return [401, { error: 'invalid_token' }];
    }
    const issued = this.#issue();
    await this.refreshGate;
    return issued;
  }

  #issue(): Reply {
    this.#issued += 1;
    this.#access = `access-${String(this.#issued)}`;
    this.#refresh = `refresh-${String(this.#issued)}`;
    const pair = { access_token: this.#access, refresh_token: this.#refresh };
    return [200, { ...pair, expires_in: this.expiresIn, token_type: 'Bearer' }];
  }
}
