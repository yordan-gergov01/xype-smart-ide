import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { HubBusyError, HubUnavailableError, InvalidAnswerError, SignedOutError } from './errors.ts';
import type { LiveItem } from './hub.ts';
import { HubServer } from './testing/hub-server.ts';
import { ANSWERS, SAMPLE_CREDENTIALS, SAMPLE_PERIOD } from './testing/samples.ts';

const live = (): AbortSignal => new AbortController().signal;
let server: HubServer;

beforeEach(async () => {
  server = await HubServer.start({ silenceMs: 150 });
  await server.hub.signIn(SAMPLE_CREDENTIALS);
});
afterEach(async () => {
  vi.useRealTimers();
  await server.close();
});

describe('the session', () => {
  test('requests that meet an expired token share one renewal', async () => {
    server.expireAccess();
    const { hub } = server;
    await Promise.all([hub.board(live()), hub.board(live()), hub.spending(SAMPLE_PERIOD, live())]);
    expect(server.count('auth/refresh')).toBe(1);
    expect(hub.signedIn()).toBe(true);
  });

  test('a token is renewed before it expires', async () => {
    server.expiresIn = 0;
    await server.hub.signIn(SAMPLE_CREDENTIALS);
    server.expiresIn = 900;
    await server.hub.board(live());
    await server.hub.board(live());
    expect(server.count('auth/refresh')).toBe(1);
  });

  test('a request given up during a renewal does not lose the new token', async () => {
    let release = (): void => undefined;
    server.refreshGate = new Promise((done) => (release = done));
    server.expireAccess();
    const leave = new AbortController();
    const abandoned = server.hub.board(leave.signal);
    while (server.count('auth/refresh') === 0) await new Promise((done) => setTimeout(done, 5));
    leave.abort(new Error('left the page'));
    release();
    await expect(abandoned).rejects.toThrow('left the page');
    await expect(server.hub.board(live())).resolves.toBeDefined();
    expect(server.count('auth/refresh')).toBe(1);
  });

  test('a renewal that ends after signing out does not sign in again', async () => {
    let release = (): void => undefined;
    server.refreshGate = new Promise((done) => (release = done));
    server.expireAccess();
    const board = server.hub.board(live());
    while (server.count('auth/refresh') === 0) await new Promise((done) => setTimeout(done, 5));
    server.hub.signOut();
    release();
    await expect(board).rejects.toBeInstanceOf(SignedOutError);
    expect(server.hub.signedIn()).toBe(false);
  });

  test('a renewal the hub cannot answer now keeps the session', async () => {
    server.expireAccess();
    server.replies.set('auth/refresh', [503, { error: 'unavailable' }]);
    await expect(server.hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
    server.replies.clear();
    await expect(server.hub.board(live())).resolves.toBeDefined();
  });

  test('a renewal that fails for now does not stop a token that still works', async () => {
    // Only the date moves: past 80% of the token's 15 minutes, before its end.
    vi.useFakeTimers({ toFake: ['Date'] });
    await server.hub.signIn(SAMPLE_CREDENTIALS);
    server.hangUpOn = 'auth/refresh';
    vi.setSystemTime(Date.now() + 800_000);
    await expect(server.hub.board(live())).resolves.toBeDefined();
    expect([server.count('auth/refresh'), server.hub.signedIn()]).toEqual([1, true]);
    vi.setSystemTime(Date.now() + 200_000);
    await expect(server.hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
  });

  test('a fresh token the hub refuses ends the session', async () => {
    server.replies.set('board', [401, { error: 'invalid_token' }]);
    await expect(server.hub.board(live())).rejects.toBeInstanceOf(SignedOutError);
    expect([server.hub.signedIn(), server.count('/board')]).toEqual([false, 2]);
  });

  test('tokens and secrets never appear in an address', async () => {
    server.expireAccess();
    await server.hub.spending(SAMPLE_PERIOD, live());
    expect(server.requests).toContain('GET /api/v1/spending?from=2026-12-07&to=2026-12-20');
    expect(server.requests.join('\n')).not.toMatch(/access-|refresh-|sample-only/);
  });
});

describe('answers', () => {
  test('a rate limit says how long to wait', async () => {
    server.replies.set('board', [429, { error: 'rate_limited' }, { 'retry-after': '7' }]);
    const refused = server.hub.board(live());
    await expect(refused).rejects.toBeInstanceOf(HubBusyError);
    await expect(refused).rejects.toMatchObject({ retryAfterMs: 7000 });
  });

  test('a rate limit never asks for a wait without end', async () => {
    server.replies.set('board', [429, {}, { 'retry-after': '99999999' }]);
    await expect(server.hub.board(live())).rejects.toMatchObject({ retryAfterMs: 300_000 });
  });

  test('a hub that does not answer in time is unavailable', async () => {
    const slow = await HubServer.start({ answerWithinMs: 100 });
    await slow.hub.signIn(SAMPLE_CREDENTIALS);
    slow.refreshGate = new Promise(() => undefined);
    slow.expireAccess();
    await expect(slow.hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
    await slow.close();
  });

  test('a page instead of JSON is refused', async () => {
    server.replies.set('board', [200, '<!doctype html>']);
    await expect(server.hub.board(live())).rejects.toBeInstanceOf(InvalidAnswerError);
  });

  test('a redirect is not followed', async () => {
    server.replies.set('board', [302, '', { location: '/api/v1/spending' }]);
    await expect(server.hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
    expect(server.count('spending')).toBe(0);
  });

  test('a hub that is gone is unavailable', async () => {
    await server.close();
    await expect(server.hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
  });
});

describe('the stream', () => {
  test('silence ends it; keep-alives keep it', async () => {
    const items: LiveItem[] = [];
    const started = Date.now();
    const pings = setInterval(() => {
      server.write(': ping\n\n');
    }, 40);
    setTimeout(() => {
      clearInterval(pings);
    }, 300);
    for await (const item of server.hub.follow(live())) items.push(item);
    expect(items).toEqual(['ready']);
    expect(Date.now() - started).toBeGreaterThan(300);
  });

  test('a message in pieces is read whole; an unknown event is skipped', async () => {
    const items: LiveItem[] = [];
    for await (const item of server.hub.follow(live())) {
      items.push(item);
      if (item !== 'ready') continue;
      const [head, tail] = [ANSWERS.stream.slice(30, 90), ANSWERS.stream.slice(90)];
      server.write('event: later\ndata: {}\n\n');
      server.write(head);
      setTimeout(() => {
        server.write(tail);
      }, 20);
    }
    expect(items).toEqual(['ready', 'job.transition', 'job.transition']);
  });

  test('a message of another shape is refused', async () => {
    const stream = server.hub.follow(live());
    await stream.next();
    server.write('event: job\ndata: {"type":"job.deleted"}\n\n');
    await expect(stream.next()).rejects.toBeInstanceOf(InvalidAnswerError);
  });
});
