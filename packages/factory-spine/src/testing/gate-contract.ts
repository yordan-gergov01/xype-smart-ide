import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { GateAbortedError, GateRefusedError } from '#spine/errors.ts';
import { MAX_GATE_LOG_CHARS, type GateRun, type GateRunner } from '#spine/gate.ts';
import type { GateScript } from '#spine/testing/fake-gate.ts';

/** Node scripts standing in for `checks.sh`; the contract runs them with Node as the shell. */
const SCRIPTS: Readonly<Record<GateScript, string>> = {
  pass: "console.log('all good');",
  fail: "console.log('MARK-FAIL'); process.exitCode = 3;",
  slow: 'setTimeout(() => {}, 60_000);',
  noisy: `process.stdout.write('x'.repeat(${String(MAX_GATE_LOG_CHARS + 5000)})); console.log('TAIL-END');`,
};

export const SAMPLE_BASE = 'a'.repeat(40);

export interface GateFolder {
  readonly root: string;
  readonly worktree: string;
  readonly checks: (script: GateScript) => string;
  readonly run: (script: GateScript, timeoutMs?: number) => GateRun;
}

/**
 * A project folder with the scripts outside a worktree folder, as the spine lays them
 * out. Removed after the file's tests.
 */
export function gateFolder(): GateFolder {
  const root = mkdtempSync(join(tmpdir(), 'xype-gate-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const worktree = join(root, 'worktree');
  mkdirSync(worktree);
  for (const [name, body] of Object.entries(SCRIPTS)) {
    writeFileSync(join(root, `${name}.mjs`), body);
  }
  // A builder's own copy, which the gate must never run.
  writeFileSync(join(worktree, 'checks.mjs'), SCRIPTS.pass);
  const checks = (script: GateScript): string => join(root, `${script}.mjs`);
  return {
    root,
    worktree,
    checks,
    run: (script, timeoutMs = 30_000) => ({
      checksFile: checks(script),
      cwd: worktree,
      band: 'low',
      baseSha: SAMPLE_BASE,
      timeoutMs,
    }),
  };
}

const live = (): AbortSignal => new AbortController().signal;

/** A folder link from outside the worktree into it (a junction needs no rights on Windows). */
function linkIntoWorktree(folder: GateFolder): string | undefined {
  const link = join(folder.root, 'looks-outside');
  try {
    symlinkSync(folder.worktree, link, 'junction');
    return join(link, 'checks.mjs');
  } catch {
    return undefined;
  }
}

/** The behaviour every `GateRunner` must have; `make` returns one that runs `script`. */
export function gateContract(name: string, make: (script: GateScript) => GateRunner): void {
  const folder = gateFolder();
  const { run } = folder;

  describe(`${name} (GateRunner contract)`, () => {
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
      expect(result.log.length).toBeLessThanOrEqual(MAX_GATE_LOG_CHARS);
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
  const { run } = folder;
  describe('refusals', () => {
    it.each([
      ['a relative checks file', { checksFile: 'checks.sh' }],
      ['a network path', { checksFile: '\\\\localhost\\C$\\checks.sh' }],
      ['a checks file inside the worktree', { checksFile: join(folder.worktree, 'checks.mjs') }],
      ['a missing checks file', { checksFile: join(folder.root, 'none.sh') }],
      ['a missing worktree', { cwd: join(folder.root, 'gone') }],
      ['a short base', { baseSha: 'abc123' }],
      ['a zero timeout', { timeoutMs: 0 }],
      ['a timeout over two hours', { timeoutMs: 3 * 60 * 60 * 1000 }],
    ])('refuses %s before starting', async (_what, patch) => {
      await expect(make('pass').run({ ...run('pass'), ...patch }, live())).rejects.toThrow(
        GateRefusedError,
      );
    });

    it('refuses a checks file that a link places inside the worktree', async (context) => {
      const linked = linkIntoWorktree(folder);
      if (linked === undefined) context.skip('links need rights this machine does not grant');
      const gate = { ...run('pass'), checksFile: linked ?? '' };
      await expect(make('pass').run(gate, live())).rejects.toThrow(GateRefusedError);
    });
  });
}
