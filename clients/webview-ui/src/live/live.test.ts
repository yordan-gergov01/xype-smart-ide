import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { followHub } from './follow-hub.ts';
import { LiveQuery } from './live-query.ts';

import { HubBusyError, HubError, HubUnavailableError, InvalidAnswerError } from '@/hub/errors.ts';
import type { Hub, LiveItem } from '@/hub/hub.ts';
import { MemoryHub } from '@/hub/testing/memory-hub.ts';
import { SAMPLE_CREDENTIALS } from '@/hub/testing/samples.ts';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('followHub', () => {
  const start = async (hub: Hub) => {
    const seen: (LiveItem | boolean)[] = [];
    const leave = new AbortController();
    const onItem = (item: LiveItem) => void seen.push(item);
    const onLive = (live: boolean) => void seen.push(live);
    const done = followHub(hub, { onItem, onLive }, leave.signal);
    await vi.advanceTimersByTimeAsync(0);
    return { seen, leave, done };
  };
  const signedIn = async () => {
    const hub = new MemoryHub();
    await hub.signIn(SAMPLE_CREDENTIALS);
    return hub;
  };

  test('a stream that ends after a while is reopened without a warning', async () => {
    const hub = await signedIn();
    const { seen, leave, done } = await start(hub);
    await vi.advanceTimersByTimeAsync(30_000);
    hub.dropStreams();
    await vi.advanceTimersByTimeAsync(500);
    hub.emit('job.created');
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([true, 'ready', true, 'ready', 'job.created']);
    leave.abort();
    await done;
  });

  test('a hub that is down is asked less and less often', async () => {
    const hub = await signedIn();
    hub.setDown(true);
    const { seen, leave, done } = await start(hub);
    expect(seen).toEqual([false]);
    await vi.advanceTimersByTimeAsync(60_000);
    // After 1, 2, 4, 8, 16 and then every 30 seconds.
    expect(hub.asked).toHaveLength(6);
    hub.setDown(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seen.slice(-2)).toEqual([true, 'ready']);
    leave.abort();
    await done;
  });

  test('a stream that opens and breaks at once does not loop quickly', async () => {
    const hub = await signedIn();
    const { leave, done } = await start(hub);
    const drops = setInterval(() => {
      hub.dropStreams();
    }, 10);
    await vi.advanceTimersByTimeAsync(10_000);
    clearInterval(drops);
    expect(hub.asked.length).toBeLessThan(6);
    leave.abort();
    await done;
  });

  test('a stream that never gets ready is not live, however long it lasts', async () => {
    const hub: Hub = await signedIn();
    vi.spyOn(hub, 'follow').mockImplementation(async function* () {
      await new Promise((done) => setTimeout(done, 45_000));
      yield* [];
    });
    const { seen, leave, done } = await start(hub);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(seen).toEqual([false]);
    leave.abort();
    await done;
  });

  test('a rate limit is respected, and a message it cannot read is not fatal', async () => {
    const hub: Hub = await signedIn();
    const errors: Error[] = [new HubBusyError(12_000), new InvalidAnswerError('type')];
    const follow = vi.spyOn(hub, 'follow').mockImplementation(() => {
      const error = errors.shift() ?? new HubUnavailableError('down');
      return {
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }),
      };
    });
    const { leave, done } = await start(hub);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(follow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(follow).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(follow).toHaveBeenCalledTimes(3);
    leave.abort();
    await done;
  });

  test('it stops for good when the session is over', async () => {
    const hub = await signedIn();
    hub.revoke();
    const { seen, done } = await start(hub);
    await done;
    expect([seen, hub.asked]).toEqual([[], ['follow']]);
  });
});

describe('LiveQuery', () => {
  const settle = () => vi.advanceTimersByTimeAsync(0);

  test('changes that come together lead to one read, and reads keep their distance', async () => {
    let answer = 0;
    const read = vi.fn(() => Promise.resolve((answer += 1)));
    const query = new LiveQuery(read, 2000);
    query.refresh();
    await settle();
    expect(query.state()).toEqual({ value: 1, error: undefined, loading: false });
    for (let i = 0; i < 50; i += 1) query.refresh();
    await vi.advanceTimersByTimeAsync(1999);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect([read.mock.calls.length, query.state().value]).toEqual([2, 2]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('a change during a read leads to another read', async () => {
    const answers: ((value: string) => void)[] = [];
    const query = new LiveQuery(() => new Promise<string>((done) => answers.push(done)), 0);
    query.refresh();
    await settle();
    query.refresh();
    answers[0]?.('old');
    await settle();
    answers[1]?.('new');
    await settle();
    expect([query.state().value, answers.length]).toEqual(['new', 2]);
  });

  test('a failure keeps the last answer; retry asks at once', async () => {
    const read = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('good')
      .mockRejectedValueOnce(new HubUnavailableError('down'))
      .mockRejectedValueOnce(new TypeError('a bug'))
      .mockResolvedValue('better');
    const query = new LiveQuery(read, 2000);
    query.refresh();
    await settle();
    query.retry();
    await settle();
    expect(query.state()).toMatchObject({ value: 'good', error: { name: 'HubUnavailableError' } });
    query.retry();
    await settle();
    expect(query.state().error).toBeInstanceOf(HubError);
    query.retry();
    await settle();
    expect(query.state()).toEqual({ value: 'better', error: undefined, loading: false });
  });

  test('a read the hub could not answer is tried again by itself', async () => {
    const read = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new HubUnavailableError('down'))
      .mockRejectedValueOnce(new HubUnavailableError('down'))
      .mockResolvedValue('good');
    const query = new LiveQuery(read, 0);
    query.refresh();
    await vi.advanceTimersByTimeAsync(5999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(query.state().value).toBe('good');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(3);
  });

  test('an answer it cannot read is not asked for again until something changes', async () => {
    const read = vi.fn(() => Promise.reject(new InvalidAnswerError('stage')));
    const query = new LiveQuery(read, 0);
    query.refresh();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  test('a short rate limit does not shorten the interval', async () => {
    const read = vi.fn(() => Promise.reject(new HubBusyError(1000)));
    const query = new LiveQuery(read, 10_000);
    query.refresh();
    await settle();
    query.refresh();
    await vi.advanceTimersByTimeAsync(9999);
    expect(read).toHaveBeenCalledTimes(1);
    query.stop();
  });

  test('a rate limit delays the next read', async () => {
    const read = vi.fn(() => Promise.reject(new HubBusyError(9000)));
    const query = new LiveQuery(read, 2000);
    query.refresh();
    await settle();
    query.refresh();
    await vi.advanceTimersByTimeAsync(8999);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test('a stopped query aborts its read and ignores the answer', async () => {
    let signal: AbortSignal | undefined;
    let answer: (value: string) => void = () => undefined;
    const query = new LiveQuery((given) => {
      signal = given;
      return new Promise<string>((done) => (answer = done));
    }, 2000);
    query.refresh();
    await settle();
    query.stop();
    answer('late');
    await settle();
    expect([signal?.aborted, query.state().value]).toEqual([true, undefined]);
    query.refresh();
    await settle();
    answer('again');
    await settle();
    expect(query.state().value).toBe('again');
  });
});
