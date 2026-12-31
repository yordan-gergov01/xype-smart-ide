import { describe, expect, it } from 'vitest';

import { InboundSourceError, IssueRefusedError } from '#spine/errors.ts';
import { admitIssue, type IssueSource } from '#spine/issues.ts';
import type { MakeSource } from '#spine/testing/inbound-source-contract.ts';

const live = (): AbortSignal => new AbortController().signal;

/** What a tracker does beyond the contract of every source: labels, and vouching for authors. */
export function issueSourceContract(
  name: string,
  ref: (n: number) => string,
  make: MakeSource<IssueSource>,
): void {
  describe(`IssueSource contract: ${name}`, () => {
    it('tells who may start work from everyone else', async () => {
      const source = make(false);
      await expect(source.mayStart('writer', live())).resolves.toBe(true);
      await expect(source.mayStart('outsider', live())).resolves.toBe(false);
    });

    it('lets in what one rule for all sources admits', async () => {
      const source = make(false);
      await expect(admitIssue(source, ref(1), live())).resolves.toMatchObject({ ref: ref(1) });
      for (const n of [2, 3, 4]) {
        await expect(admitIssue(source, ref(n), live())).rejects.toBeInstanceOf(IssueRefusedError);
      }
    });

    it('vouches for nobody when it cannot answer', async () => {
      await expect(make(true).mayStart('writer', live())).rejects.toBeInstanceOf(
        InboundSourceError,
      );
    });

    it('knows its labels and adds one', async () => {
      const source = make(false);
      await expect(source.hasLabel('factory', live())).resolves.toBe(true);
      await expect(source.hasLabel('later', live())).resolves.toBe(false);
      await source.addLabel('later', 'For later.', live());
      await expect(source.hasLabel('later', live())).resolves.toBe(true);
      await expect(make(true).hasLabel('factory', live())).rejects.toBeInstanceOf(
        InboundSourceError,
      );
    });
  });
}
