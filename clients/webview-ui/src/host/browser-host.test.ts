// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';

import { browserHost } from './browser-host.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('the theme follows the system until nobody watches', () => {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => media);
  const apply = vi.fn();
  const stop = browserHost().watchTheme(apply);
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  stop();
  media.dispatchEvent(new Event('change'));
  expect(apply.mock.calls).toEqual([['dark'], ['light']]);
});

test("the hub is on the page's own origin", async () => {
  vi.stubGlobal('matchMedia', () => new EventTarget());
  const fetched = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('no network')));
  vi.stubGlobal('fetch', fetched);
  const { hub } = browserHost();
  await expect(hub.signIn({ clientId: 'a', clientSecret: 'b' })).rejects.toThrow(
    'cannot be reached',
  );
  expect(fetched.mock.calls[0]?.[0]).toBe(`${window.location.origin}/api/v1/auth/token`);
});
