// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';

import { ideHost, type IdeApi } from './ide-host.ts';

/** An extension that only answers the greeting. */
const api: IdeApi = {
  postMessage(message) {
    if ((message as { kind: string }).kind !== 'hello') return;
    window.dispatchEvent(
      new MessageEvent('message', { data: { kind: 'session', signedIn: true } }),
    );
  },
};

afterEach(() => {
  document.body.className = '';
});

test('the page knows the session before it is drawn', async () => {
  const { hub } = await ideHost(api);
  expect(hub.signedIn()).toBe(true);
});

test('the theme follows the IDE, high contrast included, until nobody watches', async () => {
  document.body.className = 'vscode-dark';
  const apply = vi.fn();
  const stop = (await ideHost(api)).watchTheme(apply);
  for (const name of ['vscode-light', 'vscode-high-contrast', 'vscode-high-contrast-light']) {
    document.body.className = name;
    await Promise.resolve();
  }
  stop();
  document.body.className = 'vscode-dark';
  await Promise.resolve();
  expect(apply.mock.calls.flat()).toEqual(['dark', 'light', 'dark', 'light']);
});
