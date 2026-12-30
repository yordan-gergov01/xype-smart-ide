import { SignedOutError, SignInRefusedError } from './errors.ts';
import type {
  Board,
  Credentials,
  CycleTime,
  Hub,
  LiveItem,
  Period,
  ReportName,
  Spending,
} from './hub.ts';
import type { Params } from './params.ts';
import type { Evaluation, JobRecord, JobsPage, SystemReport } from './reports.ts';

/** Where the client id and secret outlive the window. It reports its own failures. */
export interface CredentialStore {
  load(): Promise<Credentials | undefined>;
  save(credentials: Credentials): Promise<void>;
  forget(): Promise<void>;
}

/**
 * A `Hub` that signs in again by itself with the credentials the person gave once
 * (ADR-0054). The session lasts until the person signs out or the hub refuses the
 * credentials; a hub that is away does not end it, so a read fails and can be tried again.
 */
export class RememberingHub implements Hub {
  readonly #hub: Hub;
  readonly #store: CredentialStore;
  readonly #listeners = new Set<() => void>();
  #known: Credentials | undefined;
  #resuming: Promise<void> | undefined;
  #closed = false;

  private constructor(hub: Hub, store: CredentialStore, known: Credentials | undefined) {
    this.#hub = hub;
    this.#store = store;
    this.#known = known;
  }

  static async open(hub: Hub, store: CredentialStore): Promise<RememberingHub> {
    return new RememberingHub(hub, store, await store.load());
  }

  async signIn(credentials: Credentials): Promise<void> {
    await this.#hub.signIn(credentials);
    this.#know(credentials);
    await this.#store.save(credentials);
  }

  /** Forgets the credentials for every later window too. */
  signOut(): void {
    this.#hub.signOut();
    this.#know(undefined);
    void this.#store.forget();
  }

  /** For good: no later call signs in again. What was saved stays for other windows. */
  close(): void {
    this.#closed = true;
    this.#hub.signOut();
  }

  signedIn(): boolean {
    return this.#known !== undefined;
  }

  onSession(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  board(signal: AbortSignal): Promise<Board> {
    return this.#read(signal, () => this.#hub.board(signal));
  }

  spending(period: Period, signal: AbortSignal): Promise<Spending> {
    return this.#read(signal, () => this.#hub.spending(period, signal));
  }

  cycleTime(period: Period, signal: AbortSignal): Promise<CycleTime> {
    return this.#read(signal, () => this.#hub.cycleTime(period, signal));
  }

  evaluation(asked: Params, signal: AbortSignal): Promise<Evaluation> {
    return this.#read(signal, () => this.#hub.evaluation(asked, signal));
  }

  system(asked: Params, signal: AbortSignal): Promise<SystemReport> {
    return this.#read(signal, () => this.#hub.system(asked, signal));
  }

  jobsBehind(report: ReportName, asked: Params, signal: AbortSignal): Promise<JobsPage> {
    return this.#read(signal, () => this.#hub.jobsBehind(report, asked, signal));
  }

  job(id: string, signal: AbortSignal): Promise<JobRecord> {
    return this.#read(signal, () => this.#hub.job(id, signal));
  }

  async *follow(signal: AbortSignal): AsyncGenerator<LiveItem> {
    await this.#resume(signal);
    try {
      yield* this.#hub.follow(signal);
      return;
    } catch (error) {
      if (!(error instanceof SignedOutError)) throw error;
    }
    const known = await this.#resume(signal);
    try {
      yield* this.#hub.follow(signal);
    } catch (error) {
      throw this.#final(error, known);
    }
  }

  async #read<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
    await this.#resume(signal);
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof SignedOutError)) throw error;
    }
    const known = await this.#resume(signal);
    try {
      return await read();
    } catch (error) {
      throw this.#final(error, known);
    }
  }

  /** Refused right after a new sign-in: the hub does not want this person. */
  #final(error: unknown, known: Credentials): unknown {
    if (error instanceof SignedOutError) this.#refused(known);
    return error;
  }

  /** Makes sure that there is a session; calls that need one at once share the sign-in. */
  async #resume(signal: AbortSignal): Promise<Credentials> {
    if (this.#closed) throw new SignedOutError('closed');
    if (this.#known !== undefined && !this.#hub.signedIn()) {
      this.#resuming ??= this.#signInAgain(this.#known).finally(() => {
        this.#resuming = undefined;
      });
      await this.#resuming;
    }
    signal.throwIfAborted();
    if (this.#known === undefined) throw new SignedOutError('not signed in');
    return this.#known;
  }

  async #signInAgain(known: Credentials): Promise<void> {
    if (await this.#accepted(known)) return;
    // Another window may have saved a newer secret since this one read it.
    const saved = await this.#store.load();
    if (this.#closed || this.#known !== known) throw new SignedOutError('the session changed');
    if (saved !== undefined && !same(saved, known)) {
      this.#known = saved;
      if (await this.#accepted(saved)) return;
      this.#refused(saved);
    }
    this.#refused(known);
    throw new SignedOutError('the hub refused the saved credentials');
  }

  async #accepted(credentials: Credentials): Promise<boolean> {
    try {
      await this.#hub.signIn(credentials);
      return true;
    } catch (error) {
      if (error instanceof SignInRefusedError) return false;
      throw error;
    }
  }

  #refused(credentials: Credentials): void {
    if (this.#closed || this.#known !== credentials) return;
    this.#know(undefined);
    void this.#forgetIfSaved(credentials);
  }

  /** Only what the hub refused: another window may have saved something newer. */
  async #forgetIfSaved(refused: Credentials): Promise<void> {
    const saved = await this.#store.load();
    if (saved !== undefined && same(saved, refused)) await this.#store.forget();
  }

  #know(next: Credentials | undefined): void {
    const changed = (this.#known === undefined) !== (next === undefined);
    this.#known = next;
    if (changed) for (const listener of [...this.#listeners]) listener();
  }
}

function same(one: Credentials, other: Credentials): boolean {
  return one.clientId === other.clientId && one.clientSecret === other.clientSecret;
}
