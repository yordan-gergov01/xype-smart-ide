import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';
import { GATE } from 'xype-config';

import type { BoxOrder } from '#spine/box/box.ts';
import { GateAbortedError, GateRefusedError } from '#spine/errors.ts';
import { type GateRun, type GateRunner } from '#spine/gate.ts';
import type { GateScript } from '#spine/testing/fake-gate.ts';

const NOISE = GATE.maxLog + 5000;

/** The `checks.sh` each behaviour stands for. */
export const GATE_SCRIPTS: Readonly<Record<GateScript, string>> = {
  pass: 'echo all good\n',
  fail: 'echo MARK-FAIL\nexit 3\n',
  slow: 'sleep 60\n',
  noisy: `head -c ${String(NOISE)} /dev/zero | tr '\\0' x\necho TAIL-END\n`,
};

export const SAMPLE_BASE = 'a'.repeat(40);

/** A box for a project; `repository` has to be real only for real boxes. */
export const sampleOrder = (repository: string, commit = SAMPLE_BASE): BoxOrder => ({
  label: 'sample/issue-1',
  repository,
  base: commit,
  head: commit,
  dockerfile: 'FROM node:24.24.0-bookworm\n',
  install: 'true\n',
  settings: { commands: new Map(), hosts: [] },
});

export interface GateFolder {
  readonly root: string;
  readonly run: (script: GateScript, timeoutMs?: number) => GateRun;
}

/** A folder with the scripts, removed after the file's tests. */
export function gateFolder(order: (root: string) => BoxOrder = sampleOrder): GateFolder {
  const root = mkdtempSync(join(tmpdir(), 'xype-gate-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });
  for (const [name, body] of Object.entries(GATE_SCRIPTS)) {
    writeFileSync(join(root, `${name}.sh`), body);
  }
  return {
    root,
    run: (script, timeoutMs = 60_000) => ({
      checksFile: join(root, `${script}.sh`),
      order: order(root),
      band: 'low',
      timeoutMs,
      report: () => undefined,
    }),
  };
}

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `GateRunner` must have; `make` returns one that runs `script`. */
export function gateContract(
  name: string,
  make: (script: GateScript) => GateRunner,
  order?: (root: string) => BoxOrder,
): void {
  const folder = gateFolder(order);
  const { run } = folder;

  describe(`${name} (GateRunner contract)`, { timeout: 90_000 }, () => {
    it('passes only on exit 0', async () => {
      expect(await make('pass').run(run('pass'), live())).toMatchObject({
        passed: true,
        exitCode: 0,
      });
      const failed = await make('fail').run(run('fail'), live());
      expect(failed).toMatchObject({ passed: false, exitCode: 3, timedOut: false });
      expect(failed.log).toMatch(/MARK-FAIL/);
    });

    it('keeps only the end of a long log', async () => {
      const result = await make('noisy').run(run('noisy'), live());
      expect(result.log.length).toBeLessThanOrEqual(GATE.maxLog);
      expect(result.log).toMatch(/TAIL-END/);
    });

    it('fails a gate that runs past its timeout', async () => {
      const result = await make('slow').run(run('slow', 1000), live());
      expect(result).toMatchObject({ passed: false, timedOut: true });
    });

    it('stops when aborted', async () => {
      const stop = new AbortController();
      setTimeout(() => {
        stop.abort();
      }, 300).unref();
      await expect(make('slow').run(run('slow'), stop.signal)).rejects.toThrow(GateAbortedError);
    });

    refusals(folder, make);
  });
}

function refusals(folder: GateFolder, make: (script: GateScript) => GateRunner): void {
  const { root, run } = folder;
  const other =
    (patch: Partial<BoxOrder>) =>
    (gate: GateRun): GateRun => ({ ...gate, order: { ...gate.order, ...patch } });
  const having =
    (patch: Partial<GateRun>) =>
    (gate: GateRun): GateRun => ({ ...gate, ...patch });
  describe('refusals', () => {
    it.each<[string, (gate: GateRun) => GateRun]>([
      ['a relative checks file', having({ checksFile: 'checks.sh' })],
      ['a network path', having({ checksFile: '\\\\localhost\\C$\\checks.sh' })],
      ['a missing checks file', having({ checksFile: join(root, 'none.sh') })],
      ['a relative project', other({ repository: 'project' })],
      ['a short base', other({ base: 'abc123' })],
      ['a commit that is an option', other({ head: '--output=x' })],
      ['a zero timeout', having({ timeoutMs: 0 })],
      ['a timeout over two hours', having({ timeoutMs: 3 * 60 * 60 * 1000 })],
    ])('refuses %s before starting', async (_what, patch) => {
      await expect(make('pass').run(patch(run('pass')), live())).rejects.toThrow(GateRefusedError);
    });

    it('refuses a checks file that is a link', async (context) => {
      const link = join(root, 'link.sh');
      try {
        symlinkSync(join(root, 'pass.sh'), link);
      } catch {
        context.skip('links need rights this machine does not grant');
      }
      await expect(make('pass').run({ ...run('pass'), checksFile: link }, live())).rejects.toThrow(
        GateRefusedError,
      );
    });
  });
}
