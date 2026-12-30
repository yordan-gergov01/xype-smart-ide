import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { HubBusyError, SignInRefusedError } from './errors.ts';
import { HubRelay } from './hub-relay.ts';
import type { Hub } from './hub.ts';
import { MessageHub } from './message-hub.ts';
import { parsePageMessage } from './port.ts';
import { HubServer } from './testing/hub-server.ts';
import { jsonChannel } from './testing/json-channel.ts';
import { SAMPLE_CREDENTIALS, SAMPLE_PERIOD } from './testing/samples.ts';

const live = (): AbortSignal => new AbortController().signal;
const said: string[] = [];
let server: HubServer;
let relay: HubRelay;
let page: Hub;

beforeEach(async () => {
  said.length = 0;
  server = await HubServer.start();
  const [one, other] = jsonChannel((text) => said.push(text));
  relay = new HubRelay(server.hub, other);
  page = await MessageHub.connect(one);
});
afterEach(() => server.close());

test('no token ever reaches the page', async () => {
  await page.signIn(SAMPLE_CREDENTIALS);
  await page.board(live());
  server.expireAccess();
  await page.cycleTime(SAMPLE_PERIOD, live());
  expect(server.count('auth/refresh')).toBe(1);
  expect(said.join('\n')).not.toMatch(/access-|refresh-|Bearer/);
});

test('the page learns how long a busy hub asks to wait', async () => {
  await page.signIn(SAMPLE_CREDENTIALS);
  server.replies.set('board', [429, { error: 'rate_limited' }, { 'retry-after': '7' }]);
  const refused = page.board(live());
  await expect(refused).rejects.toBeInstanceOf(HubBusyError);
  await expect(refused).rejects.toMatchObject({ retryAfterMs: 7000 });
});

const calls = {
  'leaving the loop': async (): Promise<void> => {
    for await (const item of page.follow(live())) if (item === 'ready') break;
  },
  'a page that is gone': async (): Promise<void> => {
    await page.follow(live())[Symbol.asyncIterator]().next();
    relay.reset();
  },
  'a page that was loaded again': async (): Promise<void> => {
    await page.follow(live())[Symbol.asyncIterator]().next();
    parsed({ kind: 'hello' });
  },
};
let parsed: (message: unknown) => void;

test.each(Object.entries(calls))("%s aborts the stream's request", async (_name, leave) => {
  let ended = false;
  const { hub } = server;
  const follow = hub.follow.bind(hub);
  vi.spyOn(hub, 'follow').mockImplementation(async function* (signal) {
    signal.addEventListener('abort', () => {
      ended = true;
    });
    yield* follow(signal);
  });
  const [one, other] = jsonChannel();
  relay = new HubRelay(hub, other);
  page = await MessageHub.connect(one);
  parsed = (message) => {
    one.post(message);
  };
  await page.signIn(SAMPLE_CREDENTIALS);
  await leave();
  await vi.waitFor(() => {
    expect(ended).toBe(true);
  });
});

test('a page cannot ask for more than a few things at once', async () => {
  await page.signIn(SAMPLE_CREDENTIALS);
  const streams = Array.from({ length: 16 }, () => page.follow(live())[Symbol.asyncIterator]());
  await Promise.all(streams.map((stream) => stream.next()));
  await expect(page.board(live())).rejects.toBeInstanceOf(HubBusyError);
  await streams[0]?.return?.();
  await vi.waitFor(() => page.board(live()));
});

test('one sign-in at a time, and one that is too long is refused at once', async () => {
  const first = page.signIn(SAMPLE_CREDENTIALS);
  await expect(page.signIn(SAMPLE_CREDENTIALS)).rejects.toBeInstanceOf(HubBusyError);
  await first;
  const long = { ...SAMPLE_CREDENTIALS, clientSecret: 'x'.repeat(201) };
  await expect(page.signIn(long)).rejects.toBeInstanceOf(SignInRefusedError);
});

test.each([
  null,
  'board',
  { kind: 'board' },
  { kind: 'board', id: '1' },
  { kind: 'tokens', id: 1 },
  { kind: 'constructor', id: 1 },
  { kind: 'spending', id: 1, first: '2026-12-01', last: '../auth/token' },
  { kind: 'cycle-time', id: 1, first: '2026-12-01' },
  { kind: 'evaluation', id: 1, first: '2026-12-01', last: '2026-12-02' },
  { kind: 'evaluation', id: 1, asked: { from: '2026-12-01', to: 'x' } },
  { kind: 'evaluation', id: 1, asked: { repository: '../auth/token' } },
  { kind: 'system', id: 1, asked: { path: 'auth/token' } },
  { kind: 'system', id: 1, asked: [] },
  { kind: 'jobs-behind', id: 1, report: 'auth', asked: {} },
  { kind: 'jobs-behind', id: 1, asked: {} },
  { kind: 'job', id: 1, job: '../auth/token' },
  { kind: 'job', id: 1 },
  { kind: 'sign-in', id: 1, clientId: 'xc_1', clientSecret: 'x'.repeat(201) },
])('a message that is not agreed is dropped: %j', (message) => {
  expect(parsePageMessage(message)).toBeUndefined();
});
