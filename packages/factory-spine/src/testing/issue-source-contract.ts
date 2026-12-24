import { describe, expect, it } from 'vitest';

import { IssueSourceError } from '#spine/errors.ts';
import type { IssueRecord, IssueSource } from '#spine/issues.ts';
import { sampleIssue } from '#spine/testing/memory-issue-source.ts';

/** The issues and writers every adapter under contract is given. */
export const CONTRACT_ISSUES: readonly IssueRecord[] = [
  sampleIssue(1, { body: 'Line one\nline two\n' }),
  sampleIssue(2, { labels: ['bug'] }),
  sampleIssue(3, { open: false }),
  sampleIssue(4, { author: 'outsider', labels: ['factory', 'bug'] }),
];
export const CONTRACT_WRITERS: readonly string[] = ['writer'];

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `IssueSource` must have; `make(broken)` builds one over the data above. */
export function issueSourceContract(name: string, make: (broken: boolean) => IssueSource): void {
  describe(`IssueSource contract: ${name}`, () => {
    it('lists the open issues with a label', async () => {
      const numbers = await make(false).labelled('factory', live());
      expect([...numbers].sort((a, b) => a - b)).toEqual([1, 4]);
    });

    it('knows its labels and adds one', async () => {
      const source = make(false);
      await expect(source.hasLabel('factory', live())).resolves.toBe(true);
      await expect(source.hasLabel('later', live())).resolves.toBe(false);
      await source.addLabel('later', 'For later.', live());
      await expect(source.hasLabel('later', live())).resolves.toBe(true);
      await expect(make(true).hasLabel('factory', live())).rejects.toBeInstanceOf(IssueSourceError);
    });

    it('reports an issue with its state, labels and author', async () => {
      const source = make(false);
      await expect(source.get(1, live())).resolves.toEqual(CONTRACT_ISSUES[0]);
      await expect(source.get(3, live())).resolves.toMatchObject({ open: false });
      await expect(source.get(4, live())).resolves.toMatchObject({
        author: 'outsider',
        labels: ['factory', 'bug'],
      });
    });

    it('fails with IssueSourceError for an issue that does not exist', async () => {
      await expect(make(false).get(99, live())).rejects.toBeInstanceOf(IssueSourceError);
    });

    it('tells writers from everyone else', async () => {
      const source = make(false);
      await expect(source.canWrite('writer', live())).resolves.toBe(true);
      await expect(source.canWrite('outsider', live())).resolves.toBe(false);
    });

    it('fails with IssueSourceError when the source cannot answer', async () => {
      await expect(make(true).labelled('factory', live())).rejects.toBeInstanceOf(IssueSourceError);
    });
  });
}
