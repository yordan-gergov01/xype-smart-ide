import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AccountStoreError } from '#spine/errors.ts';
import { parseFactoryConfig, type VerifyConfig } from '#spine/factory-config.ts';
import { noAccountStore, parseSaved, purposeOf, signInFor } from '#spine/test-account.ts';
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

  it('needs a sign-in page', async () => {
    const signIn = signInFor(new MemoryAccountStore(), 'one', config({}));
    await expect(signIn).rejects.toThrow('the config names no sign-in');
  });

  it('takes nothing from an entry it did not write', () => {
    const purpose = 'c'.repeat(64);
    const wrong = [
      { name: '', password: 'b', purpose },
      { name: 'a', password: 'b\n', purpose },
      { name: 'a', password: 'b', purpose: 1 },
    ].map((entry) => JSON.stringify(entry));
    for (const text of ['', '{}', '[]', '{"name":"a","password":"b"}', '{"name":1}', ...wrong]) {
      expect(parseSaved(text)).toBeUndefined();
    }
  });
});

describe('a system that keeps no account', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const account = { name: 'n', password: 'hidden', purpose: 'c'.repeat(64) };

  it('refuses everything where there is no adapter yet', async () => {
    const store = noAccountStore();
    const all = [store.read('one', ''), store.write('one', account), store.remove('one')];
    for (const refused of all) await expect(refused).rejects.toThrow('on Windows only');
  });

  it('says so when the Credential Manager cannot be asked, without naming the account', async () => {
    vi.stubEnv('SystemRoot', join(tmpdir(), 'no-windows-here'));
    const store = new WindowsAccountStore('xype-factory-test/');
    const all = [
      store.read('one', account.purpose),
      store.write('one', account),
      store.remove('one'),
    ];
    for (const refused of all) {
      await expect(refused).rejects.toBeInstanceOf(AccountStoreError);
      await expect(refused).rejects.not.toThrow('hidden');
    }
  });
});
