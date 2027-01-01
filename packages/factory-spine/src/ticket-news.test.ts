import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HubClient } from '#spine/hub-client.ts';
import { HubEventSink } from '#spine/hub-event-sink.ts';
import { HubTicketNews } from '#spine/hub-ticket-news.ts';
import type { TicketNews } from '#spine/ticket-news.ts';
import { sampleEvent } from '#spine/testing/event-sink-contract.ts';
import { CLIENT_ID, CLIENT_SECRET, FakeHub } from '#spine/testing/fake-hub.ts';
import { MemoryTicketNews } from '#spine/testing/memory-ticket-news.ts';

const live = (): AbortSignal => new AbortController().signal;

let hub: FakeHub;
let origin: string;

beforeEach(async () => {
  hub = new FakeHub();
  origin = await hub.start();
});
afterEach(() => hub.stop());

const client = (at = origin): HubClient =>
  new HubClient({
    origin: at,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    caFile: undefined,
  });
const real = (at = origin): TicketNews => new HubTicketNews(client(at));

const CHANGES = [
  ['ABC-1', 4],
  ['ABC-60', 9],
  ['XYZ-1', 5],
] as const;

describe.each([
  [
    'HubTicketNews',
    (): TicketNews => {
      CHANGES.forEach(([ref, number]) => hub.changes.set(ref, number));
      return real();
    },
    (): TicketNews => real('http://127.0.0.1:1'),
  ],
  [
    'MemoryTicketNews',
    (): TicketNews => {
      const news = new MemoryTicketNews();
      CHANGES.forEach(([ref, number]) => news.changes.set(ref, number));
      return news;
    },
    (): TicketNews => Object.assign(new MemoryTicketNews(), { down: true }),
  ],
])('TicketNews contract: %s', (_, well, down) => {
  it('tells the newest change of the tickets asked about, however many', async () => {
    const refs = Array.from({ length: 120 }, (__, index) => `ABC-${String(index + 1)}`);
    expect(await well().latest(refs, live())).toEqual(
      new Map([
        ['ABC-1', 4],
        ['ABC-60', 9],
      ]),
    );
  });

  it('has no answer, and never throws, when it is down or stopped', async () => {
    expect(await down().latest(['ABC-1'], live())).toBeUndefined();
    expect(await well().latest(['ABC-1'], AbortSignal.abort())).toBeUndefined();
  });
});

describe('HubTicketNews', () => {
  it.each([
    ['a page', FakeHub.page(200)],
    ['a hub before webhooks', FakeHub.reply(404, { detail: 'Not Found' })],
    ['no list', FakeHub.reply(200, { changes: 'many' })],
  ])('takes %s for no answer', async (_, reply) => {
    hub.instead = reply;
    expect(await real().latest(['ABC-1'], live())).toBeUndefined();
  });

  it('signs in once together with the events that are sent meanwhile', async () => {
    const both = client();
    const [news, sink] = [new HubTicketNews(both), new HubEventSink(both)];
    hub.changes.set('ABC-1', 4);
    const answers = await Promise.all([
      sink.send([sampleEvent()], live()),
      news.latest(['ABC-1'], live()),
    ]);
    expect(answers).toEqual([{ outcome: 'stored' }, new Map([['ABC-1', 4]])]);
    expect(hub.logins).toBe(1);
  });

  it('leaves the sign-in to the events when nobody waits for the news any more', async () => {
    const both = client();
    const stop = new AbortController();
    const news = new HubTicketNews(both).latest(['ABC-1'], stop.signal);
    const sent = new HubEventSink(both).send([sampleEvent()], live());
    stop.abort();
    expect(await news).toBeUndefined();
    expect(await sent).toEqual({ outcome: 'stored' });
    expect(hub.logins).toBe(1);
  });

  it('believes nothing it did not ask about', async () => {
    const changes = [
      { key: 'ABC-1', number: 1.5 },
      { key: 'ABC-2', number: 2 },
      'ABC-1',
      { key: 'ABC-3', number: 3 },
    ];
    hub.instead = FakeHub.reply(200, { changes });
    expect(await real().latest(['ABC-1', 'ABC-3'], live())).toEqual(new Map([['ABC-3', 3]]));
  });
});
