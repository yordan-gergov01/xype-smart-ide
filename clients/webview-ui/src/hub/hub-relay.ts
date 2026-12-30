import { DASHBOARD } from 'xype-config';

import { HubBusyError, HubError } from './errors.ts';
import type { Hub } from './hub.ts';
import { parsePageMessage, type HubMessage, type PageCall, type Port } from './port.ts';

/** The extension's half: does on a `Hub` what the page asks for, and nothing else. */
export class HubRelay {
  readonly #hub: Hub;
  readonly #port: Port;
  readonly #running = new Map<number, AbortController>();
  readonly #stops: readonly (() => void)[];
  #signingIn = false;

  constructor(hub: Hub, port: Port) {
    this.#hub = hub;
    this.#port = port;
    this.#stops = [
      hub.onSession(() => {
        this.#tellSession();
      }),
      port.onMessage((message) => {
        this.#handle(message);
      }),
    ];
  }

  /** Ends every call: the page that made them is gone. */
  reset(): void {
    for (const call of this.#running.values()) call.abort();
    this.#running.clear();
  }

  dispose(): void {
    for (const stop of this.#stops) stop();
    this.reset();
  }

  #handle(received: unknown): void {
    const message = parsePageMessage(received);
    if (message === undefined) return;
    switch (message.kind) {
      case 'hello':
        // A new page counts its calls from the start again.
        this.reset();
        this.#tellSession();
        return;
      case 'sign-out':
        this.#hub.signOut();
        return;
      case 'cancel':
        this.#running.get(message.id)?.abort();
        return;
      default:
        if (!this.#running.has(message.id)) this.#start(message.id, message);
    }
  }

  #start(id: number, call: PageCall): void {
    if (this.#running.size >= DASHBOARD.maxCalls || (call.kind === 'sign-in' && this.#signingIn)) {
      const message: HubMessage = { kind: 'failed', id, error: sent(new HubBusyError(1000)) };
      this.#port.post(message);
      return;
    }
    void this.#run(id, call);
  }

  async #run(id: number, call: PageCall): Promise<void> {
    const running = new AbortController();
    const { signal } = running;
    this.#running.set(id, running);
    const tell = (message: HubMessage): void => {
      if (!signal.aborted) this.#port.post(message);
    };
    try {
      tell({ kind: 'answer', id, value: await this.#answer(id, call, signal, tell) });
    } catch (error) {
      tell({ kind: 'failed', id, error: sent(error) });
    } finally {
      if (this.#running.get(id) === running) this.#running.delete(id);
    }
  }

  async #answer(
    id: number,
    call: PageCall,
    signal: AbortSignal,
    tell: (message: HubMessage) => void,
  ): Promise<unknown> {
    switch (call.kind) {
      case 'sign-in':
        this.#signingIn = true;
        try {
          await this.#hub.signIn({ clientId: call.clientId, clientSecret: call.clientSecret });
        } finally {
          this.#signingIn = false;
        }
        return null;
      case 'board':
        return this.#hub.board(signal);
      case 'spending':
        return this.#hub.spending({ first: call.first, last: call.last }, signal);
      case 'cycle-time':
        return this.#hub.cycleTime({ first: call.first, last: call.last }, signal);
      case 'evaluation':
        return this.#hub.evaluation(call.asked, signal);
      case 'system':
        return this.#hub.system(call.asked, signal);
      case 'jobs-behind':
        return this.#hub.jobsBehind(call.report, call.asked, signal);
      case 'job':
        return this.#hub.job(call.job, signal);
      case 'follow':
        return this.#follow(id, signal, tell);
    }
  }

  async #follow(
    id: number,
    signal: AbortSignal,
    tell: (message: HubMessage) => void,
  ): Promise<null> {
    for await (const item of this.#hub.follow(signal)) tell({ kind: 'item', id, item });
    return null;
  }

  #tellSession(): void {
    const message: HubMessage = { kind: 'session', signedIn: this.#hub.signedIn() };
    this.#port.post(message);
  }
}

function sent(error: unknown): { name: string; retryAfterMs?: number } {
  if (error instanceof HubBusyError) return { name: error.name, retryAfterMs: error.retryAfterMs };
  return { name: error instanceof HubError ? error.name : 'HubUnavailableError' };
}
