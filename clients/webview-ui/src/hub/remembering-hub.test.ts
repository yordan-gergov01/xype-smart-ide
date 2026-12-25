import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { HubUnavailableError, SignedOutError } from './errors.ts';
import { RememberingHub } from './remembering-hub.ts';
import { HubServer } from './testing/hub-server.ts';
import { MemoryStore } from './testing/memory-store.ts';
import { SAMPLE_BOARD, SAMPLE_CREDENTIALS, SAMPLE_PERIOD } from './testing/samples.ts';

const live = (): AbortSignal => new AbortController().signal;
let server: HubServer;

beforeEach(async () => {
  server = await HubServer.start();
});
afterEach(() => server.close());

test('a new window needs no sign-in, and calls at once share one', async () => {
  const hub = await RememberingHub.open(server.hub, new MemoryStore(SAMPLE_CREDENTIALS));
  expect(hub.signedIn()).toBe(true);
  expect(server.requests).toEqual([]);
  await Promise.all([hub.board(live()), hub.spending(SAMPLE_PERIOD, live())]);
  expect(server.count('auth/token')).toBe(1);
});

test('signs in again when the hub ended the session, and only once', async () => {
  const store = new MemoryStore(SAMPLE_CREDENTIALS);
  const hub = await RememberingHub.open(server.hub, store);
  await hub.board(live());
  server.revoke();
  await expect(hub.board(live())).resolves.toEqual(SAMPLE_BOARD);
  expect(server.count('auth/token')).toBe(2);

  server.replies.set('board', [401, { error: 'invalid_token' }]);
  await expect(hub.board(live())).rejects.toBeInstanceOf(SignedOutError);
  expect(server.count('auth/token')).toBe(3);
  expect([hub.signedIn(), store.saved]).toEqual([false, undefined]);
});

test('a hub that is away keeps what was saved; one that refuses it does not', async () => {
  const store = new MemoryStore(SAMPLE_CREDENTIALS);
  const hub = await RememberingHub.open(server.hub, store);
  server.setDown(true);
  await expect(hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
  expect([hub.signedIn(), store.saved]).toEqual([true, SAMPLE_CREDENTIALS]);

  server.setDown(false);
  server.replies.set('auth/token', [401, { error: 'invalid_credentials' }]);
  await expect(hub.board(live())).rejects.toBeInstanceOf(SignedOutError);
  expect([hub.signedIn(), store.saved]).toEqual([false, undefined]);
});

test('saves what the hub accepted, until the person signs out', async () => {
  const store = new MemoryStore();
  const hub = await RememberingHub.open(server.hub, store);
  await expect(hub.signIn({ ...SAMPLE_CREDENTIALS, clientSecret: 'wrong' })).rejects.toThrow();
  expect(store.saved).toBeUndefined();
  await hub.signIn(SAMPLE_CREDENTIALS);
  expect(store.saved).toEqual(SAMPLE_CREDENTIALS);
  hub.signOut();
  expect(store.saved).toBeUndefined();
});

test('a window with an old secret takes the newer one and never deletes it', async () => {
  const old = { ...SAMPLE_CREDENTIALS, clientSecret: 'before-the-rotation' };
  const store = new MemoryStore(old);
  const window = await RememberingHub.open(server.hub, store);
  await store.save(SAMPLE_CREDENTIALS);
  await expect(window.board(live())).resolves.toEqual(SAMPLE_BOARD);
  expect([window.signedIn(), store.saved]).toEqual([true, SAMPLE_CREDENTIALS]);
});

test('closing ends a sign-in under way and saves nothing', async () => {
  const store = new MemoryStore();
  const hub = await RememberingHub.open(server.hub, store);
  const late = hub.signIn(SAMPLE_CREDENTIALS);
  hub.close();
  await expect(late).rejects.toBeInstanceOf(SignedOutError);
  expect(store.saved).toBeUndefined();
});

test('a closed session stays closed, whatever was under way', async () => {
  const store = new MemoryStore(SAMPLE_CREDENTIALS);
  const hub = await RememberingHub.open(server.hub, store);
  await hub.board(live());
  let answer = (): void => undefined;
  server.refreshGate = new Promise((done) => {
    answer = done;
  });
  server.expireAccess();
  const reading = hub.board(live());
  await vi.waitFor(() => {
    expect(server.count('auth/refresh')).toBe(1);
  });
  hub.close();
  answer();
  await expect(reading).rejects.toBeInstanceOf(SignedOutError);
  expect([server.hub.signedIn(), server.count('auth/token')]).toEqual([false, 1]);
  expect(store.saved).toEqual(SAMPLE_CREDENTIALS);
});
