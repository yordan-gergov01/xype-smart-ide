import { describe, expect, it } from 'vitest';

import type { EventSink } from '#spine/event-sink.ts';
import { createdEvent, type HubEvent } from '#spine/hub-events.ts';
import { newJob } from '#spine/job.ts';

export type SinkScenario = 'well' | 'down' | 'signed-out';

export interface SinkUnderTest {
  readonly sink: EventSink;
  readonly stored: () => readonly HubEvent[];
}

export const sampleEvent = (issue = 7): HubEvent =>
  createdEvent('Acme/Shop', { ...newJob(7, new Date('2026-12-16T10:00:00Z')), issue });

/** An event no sink takes; the builders never make one. */
export const badEvent = (): HubEvent => sampleEvent(0);

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `EventSink` must have; `make` returns one in `scenario`. */
export function eventSinkContract(
  name: string,
  make: (scenario: SinkScenario) => Promise<SinkUnderTest>,
): void {
  describe(`EventSink contract: ${name}`, () => {
    it('stores a batch in order, and a repeated event once', async () => {
      const { sink, stored } = await make('well');
      const events = [sampleEvent(1), sampleEvent(2)];
      expect(await sink.check(live())).toBeUndefined();
      expect(await sink.send(events, live())).toEqual({ outcome: 'stored' });
      expect(await sink.send(events, live())).toEqual({ outcome: 'stored' });
      expect(stored()).toEqual(events);
    });

    it('refuses a batch with a bad event and stores none of it', async () => {
      const { sink, stored } = await make('well');
      expect(await sink.send([sampleEvent(), badEvent()], live())).toEqual({ outcome: 'refused' });
      expect(stored()).toEqual([]);
    });

    it.each([
      ['down', 'unreachable'],
      ['signed-out', 'sign-in'],
    ] as const)('says later, never throws, when it is %s', async (scenario, trouble) => {
      const { sink, stored } = await make(scenario);
      expect(await sink.check(live())).toBe(trouble);
      expect(await sink.send([sampleEvent()], live())).toMatchObject({ outcome: 'later', trouble });
      expect(stored()).toEqual([]);
    });

    it('says later when it is stopped', async () => {
      const { sink } = await make('well');
      expect(await sink.send([sampleEvent()], AbortSignal.abort())).toMatchObject({
        outcome: 'later',
      });
    });
  });
}
