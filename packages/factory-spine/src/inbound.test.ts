import { describe, expect, it } from 'vitest';

import { InboundSourceError } from '#spine/errors.ts';
import { eventKey, waitingAt, type InboundEvent } from '#spine/inbound.ts';
import { MemoryIssueSource } from '#spine/testing/memory-issue-source.ts';

const live = (): AbortSignal => new AbortController().signal;

/** A source named `tracker` that tells of these events as they are. */
function telling(...events: readonly InboundEvent[]): MemoryIssueSource {
  const source = new MemoryIssueSource([], [], false, 'tracker');
  source.waiting = () => Promise.resolve(events);
  return source;
}

describe('waitingAt', () => {
  it('gives each thing once, in the order of its numbers', async () => {
    const refs = ['ABC-10', 'ABC-9', 'ABC-10'];
    const source = telling(...refs.map((ref) => ({ source: 'tracker', ref })));
    const waiting = await waitingAt(source, live());
    expect(waiting.map(eventKey)).toEqual(['tracker/ABC-9', 'tracker/ABC-10']);
  });

  it.each(['', '..', '../x', 'a/b', '-R', 'a b', 'a\nb', 'a\u001b[2J', 'x'.repeat(65)])(
    'refuses the ref %j',
    async (ref) => {
      const waiting = waitingAt(telling({ source: 'tracker', ref }), live());
      await expect(waiting).rejects.toBeInstanceOf(InboundSourceError);
      await expect(waiting).rejects.toThrow('tracker told of something in an unknown form');
    },
  );

  it('passes on the source and the ref, and nothing else', async () => {
    const event = { source: 'tracker', ref: 'ABC-1', title: 'A title' };
    expect(await waitingAt(telling(event), live())).toEqual([{ source: 'tracker', ref: 'ABC-1' }]);
  });

  it('refuses an event that names another source', async () => {
    const waiting = waitingAt(telling({ source: 'github', ref: '1' }), live());
    await expect(waiting).rejects.toBeInstanceOf(InboundSourceError);
  });
});

describe('eventKey', () => {
  it('keeps the same ref of two sources apart', () => {
    expect(eventKey({ source: 'github', ref: '7' })).not.toBe(
      eventKey({ source: 'tracker', ref: '7' }),
    );
  });
});
