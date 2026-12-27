import { describe, expect, it } from 'vitest';

import { CodeHostError } from '#spine/errors.ts';
import { markOf, type ProposalHost } from '#spine/proposal-host.ts';
import type { ProposalSetup } from '#spine/testing/memory-proposal-host.ts';

const live = (): AbortSignal => new AbortController().signal;
const [A, B] = ['a'.repeat(16), 'b'.repeat(16)];
const draft = (mark: string) => ({
  title: 'Explorer: sample',
  body: `Text.\n\n${markOf('explorer', mark)}`,
});

/** The behaviour every `ProposalHost` must have; the signed-in account is `me`. */
export function proposalHostContract(
  name: string,
  make: (setup: ProposalSetup) => ProposalHost,
): void {
  describe(`${name} (ProposalHost contract)`, () => {
    it('knows what it created, and nothing of someone else', async () => {
      const others = { ...draft(B), author: 'someone' };
      const plain = { title: 'By hand', body: 'No mark.', author: 'me' };
      const host = make({ issues: [others, plain] });
      expect(await host.known(live())).toEqual([]);
      const { url } = await host.create(draft(A), live());
      expect(url).toBe('https://github.com/sample/repo/issues/3');
      expect(await host.known(live())).toEqual([
        { kind: 'explorer', number: 3, title: 'Explorer: sample', fingerprint: A },
      ]);
    });

    it('takes only the last mark, so text above it cannot name another finding', async () => {
      const body = `${markOf('explorer', B)}\n\n${markOf('explorer', A)}`;
      const host = make({ issues: [{ title: 'x', body, author: 'me' }] });
      expect((await host.known(live())).map((known) => known.fingerprint)).toEqual([A]);
    });

    it('tells the kinds apart, and a quoted mark of the other kind counts for nothing', async () => {
      const body = `${markOf('explorer', B)}\n\n${markOf('retro', A)}`;
      const host = make({ issues: [{ title: 'x', body, author: 'me' }] });
      expect(await host.known(live())).toEqual([
        { kind: 'retro', number: 1, title: 'x', fingerprint: A },
      ]);
    });

    it('fails when the host cannot answer or lets an issue into the factory by itself', async () => {
      await expect(make({ broken: true }).known(live())).rejects.toThrow(CodeHostError);
      await expect(make({ broken: true }).create(draft(A), live())).rejects.toThrow(CodeHostError);
      const labelling = make({ autoLabels: ['factory'] });
      await expect(labelling.create(draft(A), live())).rejects.toThrow(/label factory/);
    });
  });
}
