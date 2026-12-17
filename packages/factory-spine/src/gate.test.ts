import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { GateRefusedError } from '#spine/errors.ts';
import { GATE_VARIABLES, ShellGate } from '#spine/shell-gate.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { SAMPLE_BASE, gateContract, gateFolder } from '#spine/testing/gate-contract.ts';

const nodeShell = (env: Record<string, string | undefined> = process.env): ShellGate =>
  new ShellGate({ shell: { file: process.execPath, args: [] }, env, graceMs: 300 });

gateContract('FakeGate', (script) => new FakeGate(script));
gateContract('ShellGate with Node as the shell', () => nodeShell());

const live = (): AbortSignal => new AbortController().signal;
const folder = gateFolder();

describe('ShellGate', () => {
  it('hands the checks only allowed variables, the base commit and CI', async () => {
    const probe = join(folder.root, 'env.mjs');
    writeFileSync(probe, 'console.log(JSON.stringify(process.env));');
    const env = {
      ...process.env,
      XYPE_CANARY: 'x',
      CLAUDE_CODE_OAUTH_TOKEN: 'not-a-real-value',
      GH_TOKEN: 'not-a-real-value',
      ANTHROPIC_BASE_URL: 'not-a-real-value',
      HTTPS_PROXY: 'http://user:pw@proxy.invalid',
    };
    const result = await nodeShell(env).run({ ...folder.run('pass'), checksFile: probe }, live());
    const seen = JSON.parse(result.log) as Record<string, string>;
    const names = Object.keys(seen).map((n) => n.toUpperCase());
    expect(seen).toMatchObject({ CI: 'true', XYPE_BASE_SHA: SAMPLE_BASE });
    // Windows adds a few system variables of its own (LOGONSERVER, USERNAME, ...).
    for (const name of [
      'XYPE_CANARY',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'GH_TOKEN',
      'ANTHROPIC_BASE_URL',
      'HTTPS_PROXY',
    ]) {
      expect(names).not.toContain(name);
    }
    expect(GATE_VARIABLES).not.toContain('GH_TOKEN');
  });

  it('fails the gate, without throwing, when the shell cannot start', async () => {
    const gate = new ShellGate({ shell: { file: '/xype-no-such-folder/sh', args: [] }, env: {} });
    const result = await gate.run(folder.run('pass', 5000), live());
    expect(result).toMatchObject({ passed: false, exitCode: null });
    expect(result.log).not.toMatch(/xype-no-such-folder/);
  });

  // On Windows a leftover cannot be ended safely once the shell has exited (ADR-0044).
  it.skipIf(process.platform === 'win32')('ends what the checks left running', async () => {
    const marker = join(folder.root, 'leftover.txt');
    const script = join(folder.root, 'leaves-a-child.mjs');
    const child = `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'), 1500)`;
    writeFileSync(
      script,
      `import { spawn } from 'node:child_process';\n` +
        `spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'ignore' }).unref();\n`,
    );
    const result = await nodeShell().run({ ...folder.run('pass'), checksFile: script }, live());
    expect(result.passed).toBe(true);
    await sleep(2500);
    expect(existsSync(marker)).toBe(false);
  });

  it('refuses a shell given by a relative path', () => {
    expect(() => new ShellGate({ shell: { file: 'sh', args: [] }, env: {} })).toThrow(
      GateRefusedError,
    );
  });
});
