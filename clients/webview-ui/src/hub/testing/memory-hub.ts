import {
  HubUnavailableError,
  NotFoundError,
  SignedOutError,
  SignInRefusedError,
} from '@/hub/errors.ts';
import type {
  Board,
  Credentials,
  CycleTime,
  EventType,
  Hub,
  LiveItem,
  Period,
  ReportName,
  Spending,
} from '@/hub/hub.ts';
import type { Params } from '@/hub/params.ts';
import type { Evaluation, JobRecord, JobsPage, SystemReport } from '@/hub/reports.ts';
import type { HubWorld } from './hub-contract.ts';
import {
  SAMPLE_BOARD,
  SAMPLE_CREDENTIALS,
  SAMPLE_CYCLE_TIME,
  SAMPLE_EVALUATION,
  SAMPLE_JOBS,
  SAMPLE_RECORD,
  SAMPLE_SPENDING,
  SAMPLE_SYSTEM,
} from './samples.ts';

/** `from=2026-12-01 agent=builder`, as `asked` keeps it. */
const words = (asked: Params): string =>
  Object.entries(asked)
    .map(([name, value]) => `${name}=${value}`)
    .join(' ');

/** The hub in memory, and the world behind it: what it answers and when it breaks. */
export class MemoryHub implements Hub, HubWorld {
  readonly hub = this;
  boardAnswer: Board = SAMPLE_BOARD;
  spendingAnswer: Spending = SAMPLE_SPENDING;
  cycleTimeAnswer: CycleTime = SAMPLE_CYCLE_TIME;
  evaluationAnswer: Evaluation = SAMPLE_EVALUATION;
  systemAnswer: SystemReport = SAMPLE_SYSTEM;
  jobsAnswer: JobsPage = SAMPLE_JOBS;
  /** What was asked, oldest first: `board`, `spending 2026-12-07 2026-12-20`, `follow`. */
  readonly asked: string[] = [];
  #down = false;
  #open = false;
  #turn = 0;
  #revoked = false;
  readonly #listeners = new Set<() => void>();
  readonly #streams = new Set<ReadableStreamDefaultController<LiveItem>>();

  async signIn({ clientId, clientSecret }: Credentials): Promise<void> {
    this.#turn += 1;
    const turn = this.#turn;
    await Promise.resolve();
    if (this.#down) throw new HubUnavailableError('down');
    const known = SAMPLE_CREDENTIALS;
    if (clientId !== known.clientId || clientSecret !== known.clientSecret) {
      throw new SignInRefusedError('refused');
    }
    if (this.#turn !== turn) throw new SignedOutError('the session changed');
    this.#revoked = false;
    this.#session(true);
  }

  signOut(): void {
    this.#turn += 1;
    this.#session(false);
  }

  signedIn(): boolean {
    return this.#open;
  }

  onSession(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  board(signal: AbortSignal): Promise<Board> {
    return this.#answer('board', signal, () => this.boardAnswer);
  }

  spending({ first, last }: Period, signal: AbortSignal): Promise<Spending> {
    return this.#answer(`spending ${first} ${last}`, signal, () => this.spendingAnswer);
  }

  cycleTime({ first, last }: Period, signal: AbortSignal): Promise<CycleTime> {
    return this.#answer(`cycle-time ${first} ${last}`, signal, () => this.cycleTimeAnswer);
  }

  evaluation(asked: Params, signal: AbortSignal): Promise<Evaluation> {
    return this.#answer(`evaluation ${words(asked)}`, signal, () => this.evaluationAnswer);
  }

  system(asked: Params, signal: AbortSignal): Promise<SystemReport> {
    return this.#answer(`system ${words(asked)}`, signal, () => this.systemAnswer);
  }

  jobsBehind(report: ReportName, asked: Params, signal: AbortSignal): Promise<JobsPage> {
    return this.#answer(`${report}/jobs ${words(asked)}`, signal, () => this.jobsAnswer);
  }

  job(id: string, signal: AbortSignal): Promise<JobRecord> {
    return this.#answer(`job ${id}`, signal, () => {
      if (id !== SAMPLE_RECORD.job.id) throw new NotFoundError('no such job');
      return SAMPLE_RECORD;
    });
  }

  async *follow(signal: AbortSignal): AsyncGenerator<LiveItem> {
    const stream = await this.#answer('follow', signal, () => this.#stream(signal));
    for await (const item of stream) yield item;
  }

  emit(type: EventType): void {
    for (const stream of this.#streams) stream.enqueue(type);
  }

  dropStreams(): void {
    for (const stream of this.#streams) stream.close();
    this.#streams.clear();
  }

  revoke(): void {
    this.#revoked = true;
  }

  setDown(down: boolean): void {
    this.#down = down;
  }

  #stream(signal: AbortSignal): ReadableStream<LiveItem> {
    return new ReadableStream<LiveItem>({
      start: (controller) => {
        controller.enqueue('ready');
        this.#streams.add(controller);
        signal.addEventListener('abort', () => {
          if (this.#streams.delete(controller)) controller.error(signal.reason);
        });
      },
    });
  }

  async #answer<T>(asked: string, signal: AbortSignal, answer: () => T): Promise<T> {
    this.asked.push(asked);
    // Like a real answer, never in the same turn.
    await Promise.resolve();
    signal.throwIfAborted();
    if (this.#open && this.#revoked) this.#session(false);
    if (!this.#open) throw new SignedOutError('not signed in');
    if (this.#down) throw new HubUnavailableError('down');
    return answer();
  }

  #session(open: boolean): void {
    if (this.#open === open) return;
    this.#open = open;
    for (const listener of [...this.#listeners]) listener();
  }
}
