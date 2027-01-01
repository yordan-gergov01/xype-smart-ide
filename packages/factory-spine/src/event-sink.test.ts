import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HubClient } from '#spine/hub-client.ts';
import { HubEventSink } from '#spine/hub-event-sink.ts';
import type { HubSettings } from '#spine/hub-settings.ts';
import { eventSinkContract, sampleEvent } from '#spine/testing/event-sink-contract.ts';
import { CLIENT_ID, CLIENT_SECRET, FakeHub } from '#spine/testing/fake-hub.ts';
import { removeTestDir } from '#spine/testing/git-repo.ts';
import { MemoryEventSink } from '#spine/testing/memory-event-sink.ts';

const live = (): AbortSignal => new AbortController().signal;

let hub: FakeHub;
let origin: string;

beforeEach(async () => {
  hub = new FakeHub();
  origin = await hub.start();
});

afterEach(() => hub.stop());

const sinkFor = (over: Partial<HubSettings> = {}, limits?: { timeoutMs: number }): HubEventSink => {
  const settings = {
    origin,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    caFile: undefined,
    ...over,
  };
  return new HubEventSink(new HubClient(settings, limits));
};

eventSinkContract('HubEventSink', (scenario) => {
  const sink = sinkFor({
    ...(scenario === 'down' && { origin: 'http://127.0.0.1:1' }),
    ...(scenario === 'signed-out' && { clientSecret: `xcs_${'x'.repeat(43)}` }),
  });
  return Promise.resolve({ sink, stored: () => hub.stored });
});

eventSinkContract('MemoryEventSink', (scenario) => {
  const sink = new MemoryEventSink();
  sink.refuses = (event) => event.job.issue === 0;
  if (scenario === 'down') sink.trouble = 'unreachable';
  if (scenario === 'signed-out') sink.trouble = 'sign-in';
  return Promise.resolve({ sink, stored: () => sink.stored });
});

describe('HubEventSink', () => {
  it('signs in once and again when the token is refused or about to end', async () => {
    const sink = sinkFor();
    await sink.send([sampleEvent()], live());
    await sink.send([sampleEvent()], live());
    expect(hub.logins).toBe(1);
    hub.forgetTokens();
    expect(await sink.send([sampleEvent()], live())).toEqual({ outcome: 'stored' });
    expect(hub.logins).toBe(2);
    hub.forgetTokens();
    hub.lifetime = 10;
    await sink.send([sampleEvent()], live());
    await sink.send([sampleEvent()], live());
    expect(hub.logins).toBe(4);
  });

  it.each([
    ['a proxy page', FakeHub.reply(200, 'hello'), { trouble: 'unreachable' }],
    ['other counts', FakeHub.reply(200, { accepted: 0, ignored: 0 }), { trouble: 'unreachable' }],
    ['a failure', FakeHub.reply(503, { error: 'unavailable' }), { trouble: 'unreachable' }],
    [
      'a redirect',
      FakeHub.reply(307, {}, { location: 'http://127.0.0.1:1/' }),
      { trouble: 'unreachable' },
    ],
    [
      'too many requests',
      FakeHub.reply(429, { error: 'rate_limited' }, { 'retry-after': '7' }),
      { trouble: 'busy', afterMs: 7000 },
    ],
    [
      'a proxy that is busy',
      FakeHub.page(429, { 'retry-after': '7' }),
      { trouble: 'busy', afterMs: 7000 },
    ],
    ['a proxy without a hub', FakeHub.page(502), { trouble: 'unreachable' }],
    ['an endless answer', FakeHub.reply(200, 'x'.repeat(100_000)), { trouble: 'unreachable' }],
  ])('keeps the events after %s', async (_, reply, expected) => {
    hub.instead = reply;
    const result = await sinkFor().send([sampleEvent()], live());
    expect(result).toEqual({ outcome: 'later', ...expected });
  });

  it('takes the word of a proxy that finds the batch too large', async () => {
    hub.instead = FakeHub.page(413);
    const result = await sinkFor().send([sampleEvent()], live());
    expect(result).toEqual({ outcome: 'refused' });
  });

  it('is not held by an answer that changes the protocol', async () => {
    const strange = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.once('data', () => {
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n',
        );
      });
    });
    await new Promise<void>((done) => strange.listen(0, '127.0.0.1', done));
    const port = String((strange.address() as AddressInfo).port);
    const sink = sinkFor({ origin: `http://127.0.0.1:${port}` });
    expect(await sink.check(live())).toBe('unreachable');
    strange.close();
  });

  it('gives up on a hub that takes the connection and says nothing', async () => {
    const silent = createServer();
    await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done));
    const port = String((silent.address() as AddressInfo).port);
    const sink = sinkFor({ origin: `http://127.0.0.1:${port}` }, { timeoutMs: 50 });
    expect(await sink.check(live())).toBe('unreachable');
    silent.close();
  });

  it('never talks to an HTTPS hub its CA did not sign, or without its CA file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xype-ca-'));
    const caFile = join(dir, 'ca.crt');
    const sink = sinkFor({ origin: origin.replace('http', 'https'), caFile });
    expect(await sink.check(live())).toBe('unreachable');
    await writeFile(caFile, 'not a certificate');
    expect(await sink.check(live())).toBe('unreachable');
    expect(hub.logins).toBe(0);
    await removeTestDir(dir);
  });
});
