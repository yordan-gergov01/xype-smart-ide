import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GhProposalHost } from '#spine/gh-proposal-host.ts';
import { markOf } from '#spine/proposal-host.ts';
import { MemoryProposalHost, type ProposalSetup } from '#spine/testing/memory-proposal-host.ts';
import { proposalHostContract } from '#spine/testing/proposal-host-contract.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-gh.mjs', import.meta.url));
const live = (): AbortSignal => new AbortController().signal;

/** A `GhProposalHost` over `node fake-gh.mjs`. */
function fakeGh({ issues = [], broken = false, autoLabels = [] }: ProposalSetup) {
  const dir = mkdtempSync(join(tmpdir(), 'xype-fake-gh-'));
  const [data, log] = [join(dir, 'data.json'), join(dir, 'calls.jsonl')];
  const base = { repo: 'sample/repo', issues: [], writers: [] };
  writeFileSync(data, JSON.stringify({ ...base, broken, proposals: issues, autoLabels }));
  const host = new GhProposalHost({
    executable: { file: process.execPath, args: [FAKE] },
    repo: 'sample/repo',
    labelWaitMs: 0,
    env: { PATH: process.env.PATH ?? '', FAKE_GH_DATA: data, FAKE_GH_LOG: log, GH_REPO: 'x/y' },
  });
  return { host, data, log };
}

proposalHostContract('MemoryProposalHost', (setup) => new MemoryProposalHost(setup));
proposalHostContract('GhProposalHost', (setup) => fakeGh(setup).host);

describe('GhProposalHost', () => {
  it('finds a proposal behind the first page', async () => {
    const other = { title: 'x', body: null as unknown as string, author: 'me' };
    const issues = [
      ...Array.from({ length: 100 }, () => other),
      { title: 'y', body: markOf('explorer', 'c'.repeat(16)), author: 'me' },
    ];
    expect(await fakeGh({ issues }).host.known(live())).toHaveLength(1);
  });

  it('closes an issue that an automation labelled after it was created', async () => {
    const { host, data } = fakeGh({ autoLabels: ['Factory'] });
    await expect(host.create({ title: 'a', body: 'b' }, live())).rejects.toThrow(/was closed/);
    const { proposals } = JSON.parse(readFileSync(data, 'utf8')) as { proposals: object[] };
    expect(proposals[0]).toMatchObject({ state: 'closed' });
  });

  it('sends the title and the body only, through a file and never with a label', async () => {
    const { host, data, log } = fakeGh({});
    await host.create({ title: 'Explorer: a', body: 'secret-ish words' }, live());
    expect(readFileSync(log, 'utf8')).not.toContain('secret-ish');
    const { proposals } = JSON.parse(readFileSync(data, 'utf8')) as { proposals: unknown[] };
    expect(proposals).toEqual([
      { title: 'Explorer: a', body: 'secret-ish words', author: 'me', labels: [] },
    ]);
  });
});
