import type { TokenPair } from './answers.ts';
import { SignedOutError } from './errors.ts';

/** Exchanges a refresh token for a new pair; `SignedOutError` when the hub refuses it. */
export type Renew = (refreshToken: string) => Promise<TokenPair>;

interface Held extends TokenPair {
  readonly renewAt: number;
  readonly expiresAt: number;
}

// Early enough that a request or a stream started now does not meet the expiry.
const RENEW_AFTER = 0.8;

/**
 * The tokens of one sign-in, in memory only: a reload or a closed tab forgets them
 * (ADR-0051). Renewals never overlap, because the hub revokes the whole token family when a
 * refresh token is used twice (ADR-0014).
 */
export class TokenSession {
  readonly #renew: Renew;
  readonly #listeners = new Set<() => void>();
  #held: Held | undefined;
  #renewal: Promise<string> | undefined;
  /** Counts sign-ins and sign-outs, so that an answer to an older one is dropped. */
  #turn = 0;

  constructor(renew: Renew) {
    this.#renew = renew;
  }

  get open(): boolean {
    return this.#held !== undefined;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Signing out, or in again, while the hub answers wins over the answer. */
  async start(signIn: () => Promise<TokenPair>): Promise<void> {
    this.#turn += 1;
    const turn = this.#turn;
    const pair = await signIn();
    if (this.#turn !== turn) throw new SignedOutError('the session changed');
    this.#keep(pair);
  }

  end(): void {
    this.#turn += 1;
    this.#renewal = undefined;
    this.#hold(undefined);
  }

  /** The hub refused `access` for good; a newer session stays. */
  endWith(access: string): void {
    if (this.#held?.access === access) this.end();
  }

  /** A token to send now; `refused` is one the hub just turned down. */
  async accessToken(refused?: string): Promise<string> {
    const held = this.#held;
    if (held === undefined) throw new SignedOutError('not signed in');
    if (held.access !== refused && Date.now() < held.renewAt) return held.access;
    this.#renewal ??= this.#renewed(held);
    try {
      return await this.#renewal;
    } catch (error) {
      // The hub could not renew now, but the token has not expired yet.
      const usable = this.#held === held && held.access !== refused && Date.now() < held.expiresAt;
      if (usable) return held.access;
      throw error;
    }
  }

  async #renewed(held: Held): Promise<string> {
    try {
      const pair = await this.#renew(held.refresh);
      // Signed out, or in again, while the hub was answering: that decision stands.
      if (this.#held !== held) throw new SignedOutError('the session changed');
      this.#keep(pair);
      return pair.access;
    } catch (error) {
      // After a lost answer the refresh token may be spent. It is tried again all the same:
      // most often the request never left, and otherwise the person signs in again.
      if (this.#held === held) {
        this.#renewal = undefined;
        if (error instanceof SignedOutError) this.end();
      }
      throw error;
    }
  }

  #keep(pair: TokenPair): void {
    const lifetime = pair.expiresInSeconds * 1000;
    const now = Date.now();
    this.#renewal = undefined;
    this.#hold({ ...pair, renewAt: now + lifetime * RENEW_AFTER, expiresAt: now + lifetime });
  }

  #hold(next: Held | undefined): void {
    const changed = (this.#held === undefined) !== (next === undefined);
    this.#held = next;
    if (changed) for (const listener of [...this.#listeners]) listener();
  }
}
