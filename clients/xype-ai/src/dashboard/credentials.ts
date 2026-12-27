import type { Credentials, CredentialStore } from 'webview-ui/hub';

/** The part of the IDE's `SecretStorage` that is needed: the system's keychain. */
export interface Secrets {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

const KEY = 'xype.hub.client';

/**
 * The client id and secret of one hub in the keychain (ADR-0014). They are kept with the
 * hub's address, so another address never gets them. Without a keychain the dashboard still
 * works and asks again in the next window; `onProblem` tells the person.
 */
export class KeychainStore implements CredentialStore {
  readonly #secrets: Secrets;
  readonly #origin: string;
  readonly #onProblem: (error: unknown) => void;

  constructor(secrets: Secrets, origin: string, onProblem: (error: unknown) => void) {
    this.#secrets = secrets;
    this.#origin = origin;
    this.#onProblem = onProblem;
  }

  async load(): Promise<Credentials | undefined> {
    const text = await this.#try(() => this.#secrets.get(KEY));
    return text === undefined ? undefined : read(text, this.#origin);
  }

  async save({ clientId, clientSecret }: Credentials): Promise<void> {
    const text = JSON.stringify({ origin: this.#origin, clientId, clientSecret });
    await this.#try(() => this.#secrets.store(KEY, text));
  }

  async forget(): Promise<void> {
    await this.#try(() => this.#secrets.delete(KEY));
  }

  async #try<T>(use: () => PromiseLike<T>): Promise<T | undefined> {
    try {
      return await use();
    } catch {
      // Fixed words: the keychain's own could repeat what was to be stored.
      this.#onProblem(new Error("the system's keychain did not answer"));
      return undefined;
    }
  }
}

function read(text: string, expected: string): Credentials | undefined {
  try {
    const { origin, clientId, clientSecret } = JSON.parse(text) as Record<string, unknown>;
    if (origin !== expected) return undefined;
    if (typeof clientId !== 'string' || typeof clientSecret !== 'string') return undefined;
    return { clientId, clientSecret };
  } catch {
    return undefined;
  }
}
