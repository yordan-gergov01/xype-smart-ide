import { describe, expect, it } from 'vitest';

import { ConfigInvalidError } from '#spine/errors.ts';
import { parseFactoryConfig, previewAddress, type VerifyConfig } from '#spine/factory-config.ts';
import { verifyConfig } from '#spine/testing/orchestrator-harness.ts';

function read(more: object): VerifyConfig | undefined {
  const [text = ''] = Object.values(verifyConfig('https://test.example.com', {}, more));
  return parseFactoryConfig(text).verify;
}

const PREVIEW = { address: 'https://pr-{number}.example.com', version: '/version.txt' };
const SIGN_IN = {
  path: '/login',
  user: 'Email',
  password: 'Password',
  button: 'Sign in',
  done: 'Log out',
};

describe('verify.preview', () => {
  it('names one address per pull request, or the same for all', () => {
    const preview = read({ preview: PREVIEW })?.preview;
    expect(preview && previewAddress(preview, 42)).toBe('https://pr-42.example.com');
    const fixed = read({
      preview: { ...PREVIEW, address: 'https://staging.example.com' },
    })?.preview;
    expect(fixed && previewAddress(fixed, 42)).toBe('https://staging.example.com');
    expect(read({})?.preview).toBeUndefined();
  });

  it.each([
    ['a number in the domain itself', { address: 'https://example{number}.com' }],
    ['a number for the whole domain', { address: 'https://{number}.com' }],
    ['a number in the port', { address: 'https://a.example.com:{number}' }],
    ['a number in the user', { address: 'https://{number}@evil.example.com' }],
    ['two numbers', { address: 'https://{number}.{number}.example.com' }],
    ['another placeholder', { address: 'https://pr-{branch}.example.com' }],
    ['a path', { address: 'https://pr-{number}.example.com/app' }],
    ['plain http', { address: 'http://pr-{number}.example.com' }],
    ['a version on another address', { version: '//evil.example.com' }],
    ['a version with a query', { version: '/v?x=1' }],
    ['an unknown field', { extra: 1 }],
  ])('refuses %s', (_what, patch) => {
    expect(() => read({ preview: { ...PREVIEW, ...patch } })).toThrow(ConfigInvalidError);
  });
});

describe('verify.sign_in', () => {
  it('takes the page as a person sees it', () => {
    expect(read({ sign_in: SIGN_IN })?.signIn).toEqual(SIGN_IN);
  });

  it.each([
    ['a path that climbs', { path: '/a/../b' }],
    ['another address', { path: '/\\evil.example.com' }],
    ['an empty label', { user: '' }],
    ['two lines', { button: 'Sign\nin' }],
    ['a password', { value: 'secret' }],
  ])('refuses %s, without quoting it', (_what, patch) => {
    const bad = (): unknown => read({ sign_in: { ...SIGN_IN, ...patch } });
    expect(bad).toThrow(ConfigInvalidError);
    expect(bad).not.toThrow(/evil|secret/);
  });
});
