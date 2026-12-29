import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BoxGate } from '#spine/box/box-gate.ts';
import { BoxError } from '#spine/errors.ts';
import { FakeBoxes, type FakeBoxesOptions } from '#spine/testing/fake-boxes.ts';
import { FakeGate, type GateScript } from '#spine/testing/fake-gate.ts';
import {
  GATE_SCRIPTS,
  gateContract,
  gateFolder,
  SAMPLE_BASE,
} from '#spine/testing/gate-contract.ts';

const ENDINGS: Readonly<Record<GateScript, ReturnType<NonNullable<FakeBoxesOptions['play']>>>> = {
  pass: { log: 'all good\n' },
  fail: { exitCode: 3, log: 'MARK-FAIL\n' },
  slow: 'slow',
  noisy: { log: `${'x'.repeat(100_000)}TAIL-END\n` },
};
const scripted = (): FakeBoxes =>
  new FakeBoxes({
    play: ({ text }) => {
      const known = Object.entries(GATE_SCRIPTS).find(([, body]) => body === text);
      return ENDINGS[(known?.[0] ?? 'fail') as GateScript];
    },
  });

gateContract('FakeGate', (script) => new FakeGate(script));
gateContract('BoxGate with fake boxes', () => new BoxGate(scripted()));

const live = (): AbortSignal => new AbortController().signal;
const folder = gateFolder();

describe('BoxGate', () => {
  it('hands the checks the base commit and the band, and always closes the box', async () => {
    const boxes = scripted();
    await new BoxGate(boxes).run(folder.run('pass'), live());
    const env = { XYPE_BASE_SHA: SAMPLE_BASE, XYPE_RULE_BAND: 'low' };
    expect(boxes.scripts.map((script) => script.env)).toEqual([env]);
    const windows = join(folder.root, 'windows.sh');
    await writeFile(windows, GATE_SCRIPTS.fail.replaceAll('\n', '\r\n'));
    await new BoxGate(boxes).run({ ...folder.run('pass'), checksFile: windows }, live());
    expect(boxes.scripts[1]?.text).toBe(GATE_SCRIPTS.fail);
    await new BoxGate(boxes).run(folder.run('slow', 1000), live());
    expect(boxes.left).toBe(0);
  });

  it('fails without running the checks when the libraries cannot be installed', async () => {
    const boxes = new FakeBoxes({ installed: { exitCode: 1, log: 'no such package' } });
    const result = await new BoxGate(boxes).run(folder.run('pass'), live());
    expect(result).toMatchObject({ passed: false, exitCode: 1 });
    expect(result.log).toMatch(/install\.sh failed.*\nno such package/);
    expect([boxes.scripts, boxes.left]).toEqual([[], 0]);
  });

  it('has no way to run without a box', async () => {
    const boxes = new FakeBoxes({ missing: 'Docker does not run.' });
    await expect(new BoxGate(boxes).run(folder.run('pass'), live())).rejects.toThrow(BoxError);
  });
});
