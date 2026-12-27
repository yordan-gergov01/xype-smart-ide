import type { Credentials } from '@/hub/hub.ts';
import type { CredentialStore } from '@/hub/remembering-hub.ts';

export class MemoryStore implements CredentialStore {
  saved: Credentials | undefined;

  constructor(saved?: Credentials) {
    this.saved = saved;
  }

  load(): Promise<Credentials | undefined> {
    return Promise.resolve(this.saved);
  }

  save(credentials: Credentials): Promise<void> {
    this.saved = credentials;
    return Promise.resolve();
  }

  forget(): Promise<void> {
    this.saved = undefined;
    return Promise.resolve();
  }
}
