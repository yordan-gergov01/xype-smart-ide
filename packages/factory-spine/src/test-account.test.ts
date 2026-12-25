import { describe, expect, it } from 'vitest';

import { parseFactoryConfig, type VerifyConfig } from '#spine/factory-config.ts';
import { parseSaved, purposeOf, signInFor } from '#spine/test-account.ts';
import { accountStoreContract } from '#spine/testing/account-store-contract.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { verifyConfig } from '#spine/testing/orchestrator-harness.ts';
import { WindowsAccountStore } from '#spine/windows-account-store.ts';

accountStoreContract('MemoryAccountStore', new MemoryAccountStore());
if (process.platform === 'win32') {
  accountStoreContract('WindowsAccountStore', new WindowsAccountStore('xype-factory-test/'));
}

const SIGN_IN = { path: '/login', user: 'Email', password: 'Password', button: 'Go', done: 'Out' };

function config(more: object): VerifyConfig {
  const [text = ''] = Object.values(verifyConfig('https://test.example.com', {}, more));
  const { verify } = parseFactoryConfig(text);
  if (verify === undefined) throw new Error('no verify block');
  return verify;
}

describe('signInFor', () => {
  it('gives the account only to the addresses and the page it was saved for', async () => {
    const preview = { address: 'https://pr-{number}.example.com', version: '/v' };
    const base = config({ sign_in: SIGN_IN, preview });
    const store = new MemoryAccountStore();
    const account = { name: 'n', password: 'p' };
    await store.write('one', { ...account, purpose: purposeOf(base) });
    expect((await signInFor(store, 'one', base)).account).toEqual(account);
    const others = [
      config({ sign_in: { ...SIGN_IN, path: '/other' }, preview }),
      config({ sign_in: SIGN_IN, preview: { ...preview, address: 'https://evil.example.com' } }),
      { ...base, address: 'https://evil.example.com' },
    ];
    for (const other of others) {
      await expect(signInFor(store, 'one', other)).rejects.toThrow('save-test-account');
    }
    await expect(signInFor(store, 'two', base)).rejects.toThrow('save-test-account');
  });

  it('takes nothing from an entry it did not write', () => {
    for (const text of ['', '{}', '[]', '{"name":"a","password":"b"}', '{"name":1}']) {
      expect(parseSaved(text)).toBeUndefined();
    }
  });
});
