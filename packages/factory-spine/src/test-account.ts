import { BROWSER } from 'xype-config';

import type { SignIn, TestAccount } from '#spine/browser-checker.ts';
import { AccountStoreError } from '#spine/errors.ts';
import type { VerifyConfig } from '#spine/factory-config.ts';
import { isRecord, onlyKeys } from '#spine/fields.ts';
import { digestOf } from '#spine/owner-decisions.ts';

/** An account with the digest of the addresses and the sign-in page it was given for. */
export interface SavedAccount extends TestAccount {
  readonly purpose: string;
}

/**
 * Keeps a project's test account, once per purpose, where only the person's own programs can
 * read it, never in a file (ADR-0056). Every refusal is an AccountStoreError, without the account.
 */
export interface TestAccountStore {
  read(project: string, purpose: string): Promise<SavedAccount | undefined>;
  /** Replaces what was there for its purpose. */
  write(project: string, account: SavedAccount): Promise<void>;
  /** All of the project's; false when there was none. */
  remove(project: string): Promise<boolean>;
}

/** A store that refuses, for systems without an adapter yet. */
export function noAccountStore(): TestAccountStore {
  const refuse = (): Promise<never> =>
    Promise.reject(new AccountStoreError('a test account can be kept on Windows only so far'));
  return { read: refuse, write: refuse, remove: refuse };
}

const PROJECT = /^[A-Za-z0-9._-]{1,200}$/;
const PURPOSE = /^[0-9a-f]{64}$/;

export function checkedProject(project: string): string {
  if (!PROJECT.test(project)) throw new AccountStoreError('the project has no usable name');
  return project;
}

const isLine = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value !== '' && value.length <= max && !/\p{Cc}/u.test(value);

/** Refuses what cannot be typed into a field; the message never holds it. */
export function checkedAccount({ name, password, purpose }: SavedAccount): SavedAccount {
  if (!isLine(name, BROWSER.maxAccountName))
    throw new AccountStoreError('the name is empty or too long');
  if (!isLine(password, BROWSER.maxAccountPassword)) {
    throw new AccountStoreError('the password is empty or too long');
  }
  if (!PURPOSE.test(purpose)) throw new AccountStoreError('the account has no purpose');
  return { name, password, purpose };
}

/** Undefined for anything `write` did not make. */
export function parseSaved(text: string): SavedAccount | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || !onlyKeys(value, ['name', 'password', 'purpose'])) return undefined;
  const { name, password, purpose } = value;
  if (!isLine(name, BROWSER.maxAccountName) || !isLine(password, BROWSER.maxAccountPassword))
    return undefined;
  return typeof purpose === 'string' ? { name, password, purpose } : undefined;
}

/** Changes with every address and with the sign-in page, so no merged change can redirect it. */
export function purposeOf({ address, preview, signIn }: VerifyConfig): string {
  return digestOf(JSON.stringify([address, preview?.address ?? null, signIn ?? null]));
}

/** The sign-in the config describes, with the account saved for exactly that. */
export async function signInFor(
  store: TestAccountStore,
  project: string,
  config: VerifyConfig,
): Promise<SignIn> {
  if (config.signIn === undefined) throw new AccountStoreError('the config names no sign-in');
  const purpose = purposeOf(config);
  const saved = await store.read(project, purpose);
  if (saved?.purpose !== purpose) {
    throw new AccountStoreError(
      'no test account is saved for these addresses and this sign-in page; run save-test-account',
    );
  }
  return { ...config.signIn, account: { name: saved.name, password: saved.password } };
}
