import { describe, expect, it } from 'vitest';

import { previewNote } from '#spine/preview-check.ts';
import { verifyConfig } from '#spine/testing/orchestrator-harness.ts';

const HEAD = 'a'.repeat(40);
const RECORD = { head: HEAD, passed: 1, total: 2, checks: 'digest' };

/** As the spine writes it: a line without its end counts as cut off. */
const line = (record: object): string => `${JSON.stringify(record)}\n`;

const configOf = (more: object): string =>
  Object.values(verifyConfig('https://test.example.com', {}, more))[0] ?? '';
const PREVIEW = configOf({
  preview: { address: 'https://pr-{number}.example.com', version: '/version.txt' },
});

/** The note of a job folder that holds these two files. */
function noteOf(record: string | undefined, config: string | undefined = PREVIEW) {
  const files = new Map([
    ['base/config.json', config],
    ['preview.json', record],
  ]);
  return previewNote((name) => Promise.resolve(files.get(name)), HEAD);
}

describe('the line about the checks before the merge', () => {
  it('says what was proven on this commit', async () => {
    expect(await noteOf(line(RECORD))).toContain('1 of 2 criteria passed on this commit');
    expect(await noteOf(line(RECORD))).toContain('NOT proven');
    expect(await noteOf(line({ ...RECORD, passed: 2 }))).not.toContain('NOT proven');
  });

  it('counts a record that is damaged or made up as not run', async () => {
    const wrong = [
      { ...RECORD, passed: 3 },
      { ...RECORD, passed: -1 },
      { ...RECORD, total: '2' },
      { ...RECORD, head: 'main' },
      { ...RECORD, head: 7 },
      { ...RECORD, checks: null },
      { ...RECORD, more: true },
      { head: HEAD },
    ].map(line);
    for (const record of [undefined, '', 'not json\n', '[]\n', ...wrong]) {
      expect(await noteOf(record), record).toBe('Browser checks before the merge: not run.');
    }
  });

  it('is silent for a project without an address for pull requests, or with no usable config', async () => {
    const record = line(RECORD);
    expect(await noteOf(record, configOf({}))).toBeUndefined();
    expect(await noteOf(record, '{')).toBeUndefined();
    expect(await previewNote(() => Promise.resolve(undefined), HEAD)).toBeUndefined();
  });
});
