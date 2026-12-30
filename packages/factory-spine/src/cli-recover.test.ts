import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { integrityScope, type IntegrityDeps } from '#spine/cut-off-steps.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { takeSnapshot } from '#spine/integrity.ts';
import { StepRecord } from '#spine/step-record.ts';
import { FakeBoxes, type FakeBoxesOptions } from '#spine/testing/fake-boxes.ts';
import {
  folder,
  home,
  repo,
  spine,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import { Worktrees } from '#spine/worktrees.ts';

useSampleFactory();

const ID = 'issue-5';
/** Left by a program that has ended. */
const LEFT = `${String(spawnSync(process.execPath, ['-e', '']).pid)} 1000 x\n`;

async function recover(
  options: FakeBoxesOptions & { readonly interactive?: boolean } = {},
): Promise<{ code: number; said: string; boxes: FakeBoxes }> {
  const said: string[] = [];
  const boxes = new FakeBoxes(options);
  const signal = new AbortController().signal;
  // It needs no more of the adapters.
  const wiring = { boxes, xypeHome: home, signal, watch: new Map() } as unknown as FactoryWiring;
  const code = await main(['recover', ID], {
    out: (text) => said.push(text),
    err: (text) => said.push(text),
    interactive: options.interactive ?? true,
    cwd: repo,
    wiring,
  });
  return { code, said: said.join('\n'), boxes };
}

describe('recover', { timeout: 60_000 }, () => {
  it('makes a job ready again whose run was cut off, and removes its boxes', async () => {
    await spine.create(5);
    await folder.write(ID, 'run.lock', LEFT);
    const { code, said, boxes } = await recover();
    expect([code, said]).toEqual([0, `${ID}\tintake\tactive`]);
    expect(await folder.read(ID, 'runs.jsonl')).toContain('"stage":"intake","trouble":"lock"');
    expect(boxes.swept).toHaveLength(1);
    expect(await lstatIfAny(folder.path(ID, 'run.lock'))).toBeUndefined();
    // Cut off while it removed the lock.
    await folder.write(ID, 'run.lock.guard', LEFT);
    expect((await recover()).code).toBe(0);
    expect(await lstatIfAny(folder.path(ID, 'run.lock.guard'))).toBeUndefined();
  });

  it('holds the job when the step that was cut off changed something outside it', async () => {
    await spine.create(5);
    const trees = await Worktrees.open(repo, home);
    const before = await takeSnapshot(integrityScope({ trees } as IntegrityDeps, ID));
    const record = trees.recordPath(ID);
    await mkdir(dirname(record), { recursive: true });
    await new StepRecord(record).save(before, new Map());
    await writeFile(join(repo, '.git', 'hooks', 'pre-push'), 'planted\n');
    await folder.write(ID, 'run.lock', LEFT);
    const { code, said } = await recover();
    expect(code).toBe(0);
    expect(said).toMatch(/\theld$/);
    expect(await folder.read(ID, 'integrity-hold.txt')).toContain('git/hooks');
  });

  it('works without Docker', async () => {
    await spine.create(5);
    await folder.write(ID, 'run.lock', LEFT);
    const { code, said } = await recover({ missing: 'Docker does not run' });
    expect(code).toBe(0);
    expect(said).toContain('the next run removes them');
  });

  it('takes nothing from a program that still runs, and does nothing without a person', async () => {
    await spine.create(5);
    const live = `${String(process.pid)} ${String(Date.now())} x\n`;
    await folder.write(ID, 'run.lock', live);
    const { code, said } = await recover();
    expect(code).toBe(1);
    expect(said).toContain(`process ${String(process.pid)} since `);
    expect(await readFile(folder.path(ID, 'run.lock'), 'utf8')).toBe(live);
    await folder.write(ID, 'run.lock', LEFT);
    expect((await recover({ interactive: false })).code).toBe(1);
  });
});
