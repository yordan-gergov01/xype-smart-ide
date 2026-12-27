import { randomUUID } from 'node:crypto';

import { afterEach, describe, expect, it } from 'vitest';

import { AccountStoreError } from '#spine/errors.ts';
import type { SavedAccount, TestAccountStore } from '#spine/test-account.ts';

function refusals(store: TestAccountStore, project: string, account: SavedAccount): void {
  it('refuses what no field takes, without naming it', async () => {
    for (const wrong of [
      { password: '' },
      { password: 'secret\nline' },
      { name: '' },
      { purpose: 'any' },
    ]) {
      const refused = store.write(project, { ...account, ...wrong });
      await expect(refused).rejects.toBeInstanceOf(AccountStoreError);
      await expect(refused).rejects.not.toThrow(/secret/);
    }
    await expect(store.write('a/b', account)).rejects.toBeInstanceOf(AccountStoreError);
  });
}

/** The behaviour every `TestAccountStore` must have; it leaves no entry behind. */
export function accountStoreContract(name: string, store: TestAccountStore): void {
  describe(`TestAccountStore contract: ${name}`, { timeout: 60_000 }, () => {
    const project = `_test-${randomUUID()}`;
    const [P1, P2] = ['1'.repeat(64), '2'.repeat(64)];
    const account = {
      name: 'тест@example.com',
      password: `a "b" $c \\ ' д ${'x'.repeat(300)}`,
      purpose: P1,
    };
    afterEach(async () => {
      await store.remove(project);
    });

    it('gives back exactly what was saved, by purpose, and the newest of two', async () => {
      expect(await store.read(project, P1)).toBeUndefined();
      await store.write(project, account);
      const other = { ...account, password: 'other', purpose: P2 };
      await store.write(project, other);
      expect(await store.read(project, P1)).toEqual(account);
      expect(await store.read(project, P2)).toEqual(other);
      await store.write(project, { ...account, password: 'new' });
      expect(await store.read(project, P1)).toEqual({ ...account, password: 'new' });
      expect(await store.read(`${project}-2`, P1)).toBeUndefined();
    });

    it('forgets all of one project, and says whether there was something', async () => {
      const longer = `${project}-2`;
      await store.write(project, account);
      await store.write(project, { ...account, purpose: P2 });
      await store.write(longer, account);
      try {
        expect(await store.remove(project)).toBe(true);
        expect(await store.read(project, P1)).toBeUndefined();
        expect(await store.read(project, P2)).toBeUndefined();
        expect(await store.read(longer, P1)).toEqual(account);
        expect(await store.remove(project)).toBe(false);
      } finally {
        await store.remove(longer);
      }
    });

    refusals(store, project, account);
  });
}
