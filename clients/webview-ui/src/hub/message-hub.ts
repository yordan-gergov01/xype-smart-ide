import {
  HubBusyError,
  HubUnavailableError,
  InvalidAnswerError,
  NotFoundError,
  SignedOutError,
  SignInRefusedError,
  type HubError,
} from './errors.ts';
import type {
  Board,
  Credentials,
  CycleTime,
  Hub,
  Job,
  LiveItem,
  Period,
  ReportName,
  Spending,
} from './hub.ts';
import type { Params } from './params.ts';
import type { Evaluation, JobRecord, JobsPage, SystemReport } from './reports.ts';
import {
  LONGEST_TEXT,
  type HubMessage,
  type PageCall,
  type PageMessage,
  type Port,
  type SentError,
} from './port.ts';

interface Pending {
  readonly item: (item: LiveItem) => void;
  readonly done: (value: unknown) => void;
  readonly fail: (error: unknown) => void;
}

const NEVER = new AbortController().signal;

/**
 * The page's half: a `Hub` that asks the extension. The extension checked every answer, so
 * they are taken as they are; only the dates, which JSON has no type for, are made again.
 */
export class MessageHub implements Hub {
  readonly #port: Port;
  readonly #listeners = new Set<() => void>();
  readonly #pending = new Map<number, Pending>();
  #calls = 0;
  #signedIn = false;
  #greeted: () => void = () => undefined;

  private constructor(port: Port) {
    this.#port = port;
    port.onMessage((message) => {
      this.#handle(message as HubMessage);
    });
  }

  /** Resolves once the extension has said whether there is a session. */
  static async connect(port: Port): Promise<MessageHub> {
    const hub = new MessageHub(port);
    const greeted = new Promise<void>((done) => {
      hub.#greeted = done;
    });
    hub.#post({ kind: 'hello' });
    await greeted;
    return hub;
  }

  async signIn({ clientId, clientSecret }: Credentials): Promise<void> {
    // The extension drops such a message without an answer.
    if (Math.max(clientId.length, clientSecret.length) > LONGEST_TEXT) {
      throw new SignInRefusedError('too long for a client id or secret');
    }
    await this.#call({ kind: 'sign-in', clientId, clientSecret }, NEVER);
  }

  signOut(): void {
    this.#post({ kind: 'sign-out' });
    this.#setSession(false);
  }

  signedIn(): boolean {
    return this.#signedIn;
  }

  onSession(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async board(signal: AbortSignal): Promise<Board> {
    const { columns } = (await this.#call({ kind: 'board' }, signal)) as Board;
    return {
      columns: columns.map((column) => ({
        ...column,
        jobs: column.jobs.map(withDates),
      })),
    };
  }

  async spending({ first, last }: Period, signal: AbortSignal): Promise<Spending> {
    return (await this.#call({ kind: 'spending', first, last }, signal)) as Spending;
  }

  async cycleTime({ first, last }: Period, signal: AbortSignal): Promise<CycleTime> {
    return (await this.#call({ kind: 'cycle-time', first, last }, signal)) as CycleTime;
  }

  async evaluation(asked: Params, signal: AbortSignal): Promise<Evaluation> {
    return (await this.#call({ kind: 'evaluation', asked }, signal)) as Evaluation;
  }

  async system(asked: Params, signal: AbortSignal): Promise<SystemReport> {
    return (await this.#call({ kind: 'system', asked }, signal)) as SystemReport;
  }

  async jobsBehind(report: ReportName, asked: Params, signal: AbortSignal): Promise<JobsPage> {
    const call = { kind: 'jobs-behind', report, asked } as const;
    const { jobs, next } = (await this.#call(call, signal)) as JobsPage;
    return { jobs: jobs.map(withDates), next };
  }

  async job(id: string, signal: AbortSignal): Promise<JobRecord> {
    const { job, history } = (await this.#call({ kind: 'job', job: id }, signal)) as JobRecord;
    return { job: withDates(job), history };
  }

  async *follow(signal: AbortSignal): AsyncGenerator<LiveItem> {
    const items: LiveItem[] = [];
    let wake = (): void => undefined;
    let ending: { readonly error?: unknown } | undefined;
    const left = new AbortController();
    const end = (how: { readonly error?: unknown }): void => {
      ending = how;
      wake();
    };
    const add = (item: LiveItem): void => {
      items.push(item);
      wake();
    };
    this.#call({ kind: 'follow' }, AbortSignal.any([signal, left.signal]), add).then(
      () => {
        end({});
      },
      (error: unknown) => {
        end({ error });
      },
    );
    try {
      for (;;) {
        for (let item = items.shift(); item !== undefined; item = items.shift()) yield item;
        if (ending !== undefined) break;
        await new Promise<void>((done) => {
          wake = done;
        });
      }
      if ('error' in ending) throw ending.error;
    } finally {
      left.abort();
    }
  }

  #call(
    call: PageCall,
    signal: AbortSignal,
    item: (item: LiveItem) => void = () => undefined,
  ): Promise<unknown> {
    this.#calls += 1;
    const id = this.#calls;
    return new Promise((done, fail) => {
      const leave = (): void => {
        this.#pending.delete(id);
        this.#post({ kind: 'cancel', id });
        fail(signal.reason as Error);
      };
      if (signal.aborted) {
        fail(signal.reason as Error);
        return;
      }
      const settle =
        <T>(how: (value: T) => void) =>
        (value: T): void => {
          this.#pending.delete(id);
          signal.removeEventListener('abort', leave);
          how(value);
        };
      this.#pending.set(id, { item, done: settle(done), fail: settle(fail) });
      signal.addEventListener('abort', leave, { once: true });
      this.#post({ ...call, id });
    });
  }

  #handle(message: HubMessage): void {
    switch (message.kind) {
      case 'session':
        this.#setSession(message.signedIn);
        this.#greeted();
        return;
      case 'item':
        this.#pending.get(message.id)?.item(message.item);
        return;
      case 'answer':
        this.#pending.get(message.id)?.done(message.value);
        return;
      case 'failed':
        this.#pending.get(message.id)?.fail(received(message.error));
    }
  }

  #setSession(signedIn: boolean): void {
    if (this.#signedIn === signedIn) return;
    this.#signedIn = signedIn;
    for (const listener of [...this.#listeners]) listener();
  }

  #post(message: PageMessage): void {
    this.#port.post(message);
  }
}

/** JSON has turned them into text. */
function withDates(job: Job): Job {
  return { ...job, createdAt: new Date(job.createdAt), updatedAt: new Date(job.updatedAt) };
}

/** The views tell errors apart by class, which JSON does not keep. */
function received({ name, retryAfterMs }: SentError): HubError {
  switch (name) {
    case 'SignInRefusedError':
      return new SignInRefusedError('the hub refused the credentials');
    case 'SignedOutError':
      return new SignedOutError('there is no session');
    case 'NotFoundError':
      return new NotFoundError('the hub has no such job');
    case 'HubBusyError':
      return new HubBusyError(retryAfterMs ?? 1000);
    case 'InvalidAnswerError':
      return new InvalidAnswerError('refused by the extension');
    default:
      return new HubUnavailableError('the hub cannot be reached');
  }
}
