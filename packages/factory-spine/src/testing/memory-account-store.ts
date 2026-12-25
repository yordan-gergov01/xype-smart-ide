import {
  checkedAccount,
  checkedProject,
  type SavedAccount,
  type TestAccountStore,
} from '#spine/test-account.ts';

/** The in-memory `TestAccountStore`. */
export class MemoryAccountStore implements TestAccountStore {
  /** By project, then by purpose. */
  readonly saved = new Map<string, Map<string, SavedAccount>>();

  read(project: string, purpose: string): Promise<SavedAccount | undefined> {
    return Promise.resolve(this.saved.get(project)?.get(purpose));
  }

  async write(project: string, account: SavedAccount): Promise<void> {
    await Promise.resolve();
    const known = checkedAccount(account);
    const all = this.saved.get(checkedProject(project)) ?? new Map<string, SavedAccount>();
    this.saved.set(project, all.set(known.purpose, known));
  }

  remove(project: string): Promise<boolean> {
    return Promise.resolve(this.saved.delete(project));
  }
}
