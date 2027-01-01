import { describe, expect, it } from 'vitest';

import { InboundSourceError } from '#spine/errors.ts';
import {
  waitingAt,
  type InboundReport,
  type InboundSource,
  type ReportSource,
} from '#spine/inbound.ts';
import { sampleIssue } from '#spine/testing/memory-issue-source.ts';

/** The reports every adapter under contract is given; `ref` names the n-th as the source would. */
export function contractReports(ref: (n: number) => string): readonly InboundReport[] {
  return [
    sampleIssue(ref(1), { body: 'Line one\nline two\n' }),
    sampleIssue(ref(2), { labels: ['bug'] }),
    sampleIssue(ref(3), { open: false }),
    sampleIssue(ref(4), { author: 'outsider', labels: ['factory', 'bug'] }),
  ];
}
export const CONTRACT_WRITERS: readonly string[] = ['writer'];

/** Builds a source over the data above; a `broken` one cannot answer. */
export type MakeSource<T extends InboundSource> = (broken: boolean) => T;

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `InboundSource` must have, whatever its refs look like. */
export function inboundSourceContract(
  name: string,
  ref: (n: number) => string,
  make: MakeSource<InboundSource & ReportSource>,
): void {
  describe(`InboundSource contract: ${name}`, () => {
    it('tells what waits: its own name and a ref, and nothing of the text', async () => {
      const source = make(false);
      const own = (n: number): unknown => ({ source: source.name, ref: ref(n) });
      expect(await waitingAt(source, live())).toEqual([own(1), own(4)]);
    });

    it('tells the same again when asked again', async () => {
      const source = make(false);
      expect(await waitingAt(source, live())).toEqual(await waitingAt(source, live()));
    });

    it('tells what is open and not in the factory, and since when it is as it is', async () => {
      const found = await make(false).unsorted(live());
      expect(found.reports.map((report) => report.ref)).toEqual([ref(2)]);
      expect(found.complete).toBe(true);
      expect(found.reports[0]?.changed).toMatch(/./);
      await expect(make(true).unsorted(live())).rejects.toBeInstanceOf(InboundSourceError);
    });

    it('reads the report behind a ref', async () => {
      const source = make(false);
      const reports = contractReports(ref);
      // Each source has addresses of its own, and may know more than the others.
      const url: unknown = expect.stringMatching(/^https:\/\//);
      await expect(source.read(ref(1), live())).resolves.toMatchObject({ ...reports[0], url });
      await expect(source.read(ref(3), live())).resolves.toMatchObject({ open: false });
      await expect(source.read(ref(4), live())).resolves.toMatchObject({
        author: 'outsider',
        labels: ['factory', 'bug'],
      });
    });

    it('fails with InboundSourceError for a ref it does not have', async () => {
      await expect(make(false).read(ref(99), live())).rejects.toBeInstanceOf(InboundSourceError);
    });

    it('fails with InboundSourceError when the source cannot answer', async () => {
      const source = make(true);
      await expect(source.waiting(live())).rejects.toBeInstanceOf(InboundSourceError);
      await expect(source.read(ref(1), live())).rejects.toBeInstanceOf(InboundSourceError);
    });
  });
}
