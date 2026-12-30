import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { openProcessGroup, type ProcessGroup } from '#spine/process-group.ts';
import { localShell } from '#spine/testing/local-shell.ts';

const windows = process.platform === 'win32';
const env = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
);

const node = (group: ProcessGroup, script: string): Promise<ChildProcess> =>
  group.start({ file: process.execPath, args: ['-e', script], cwd: tmpdir(), env });

/** A script that writes a file after 3 seconds, and where it writes. */
function lateWrite(): { readonly marker: string; readonly script: string } {
  const marker = join(mkdtempSync(join(tmpdir(), 'xype-group-')), 'leftover.txt');
  const write = `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`;
  return { marker, script: `setTimeout(() => ${write}, 3000)` };
}

/** Starts `script` in its own node at once, and ends without waiting for it. */
const leave = (script: string): string =>
  `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(script)}], ` +
  `{ stdio: 'ignore', detached: ${String(windows)} }).unref()`;

describe('a process group', { timeout: 60_000 }, () => {
  it('ends what a finished program left running, also what it started at once', async () => {
    const { marker, script } = lateWrite();
    const group = await openProcessGroup();
    const child = await node(group, leave(script));
    await once(child, 'exit');
    await group.end();
    await sleep(4000);
    expect(existsSync(marker)).toBe(false);
  });

  it('covers a shell, which may start another shell', async () => {
    const { marker, script } = lateWrite();
    const shells = [localShell()];
    // The launcher Git for Windows puts next to its real shell.
    if (windows) shells.push(join(process.env.ProgramFiles ?? '', 'Git', 'bin', 'sh.exe'));
    for (const file of shells.filter((f): f is string => f !== undefined && existsSync(f))) {
      const group = await openProcessGroup();
      const line = '"$1" -e "$2" >/dev/null 2>&1 &';
      const args = ['-c', line, 'sh', process.execPath, script];
      const child = await group.start({ file, args, cwd: tmpdir(), env });
      await once(child, 'exit');
      await group.end();
    }
    await sleep(4000);
    expect(existsSync(marker)).toBe(false);
  });

  it('has ended all of it once `end` resolves', async () => {
    const group = await openProcessGroup();
    const child = await node(group, 'console.log(process.pid); setInterval(() => {}, 1000)');
    const [pid] = (await once(child.stdout ?? child, 'data')) as [Buffer];
    await group.end();
    expect(() => process.kill(Number(String(pid)), 0)).toThrow('ESRCH');
  });

  it('gives the program its input, and an empty one when there is none', async () => {
    const echo =
      "process.stdin.on('data', (d) => process.stdout.write('<' + d + '>')).on('end', () => process.stdout.write('end'))";
    for (const [input, answer] of [
      ['пароль \n x', '<пароль \n x>end'],
      [undefined, 'end'],
    ] as const) {
      const group = await openProcessGroup();
      const program = { file: process.execPath, args: ['-e', echo], cwd: tmpdir(), env };
      const child = await group.start({ ...program, ...(input !== undefined && { input }) });
      let out = '';
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
      await once(child, 'close');
      await group.end();
      expect(out).toBe(answer);
    }
  });

  it('passes on the output and the exit code, and says when a program cannot start', async () => {
    const group = await openProcessGroup();
    const child = await node(group, "process.stdout.write('hello'); process.exitCode = 7");
    let text = '';
    child.stdout?.on('data', (chunk: Buffer) => (text += chunk.toString()));
    expect((await once(child, 'close'))[0]).toBe(7);
    expect(text).toBe('hello');
    await group.end();
    const other = await openProcessGroup();
    const file = join(tmpdir(), 'xype-no-such-folder', 'x');
    const never = await other.start({ file, args: [], cwd: tmpdir(), env });
    const error = await new Promise<NodeJS.ErrnoException>((done) => never.once('error', done));
    expect(error.code).toBe('ENOENT');
    await other.end();
  });

  it('ends when the spine itself is killed in the middle of a step', async () => {
    const { marker, script } = lateWrite();
    const module = JSON.stringify(new URL('./process-group.ts', import.meta.url).href);
    const spine =
      `const { openProcessGroup } = await import(${module});` +
      'const group = await openProcessGroup();' +
      `await group.start({ file: process.execPath, args: ['-e', ${JSON.stringify(leave(script) + '; setInterval(() => {}, 1000)')}], cwd: process.cwd(), env: process.env });` +
      "console.log('started'); setInterval(() => {}, 1000);";
    const child = spawn(process.execPath, ['--input-type=module', '-e', spine], {
      stdio: ['ignore', 'pipe', 'inherit'],
      cwd: join(import.meta.dirname, '..'),
    });
    await once(child.stdout, 'data');
    await sleep(500);
    child.kill('SIGKILL');
    await once(child, 'exit');
    await sleep(4000);
    expect(existsSync(marker)).toBe(false);
  });

  it.runIf(windows)('refuses the result when the step ended the helper', async () => {
    const group = await openProcessGroup();
    const child = await node(group, 'setInterval(() => {}, 1000)');
    const exited = once(child, 'exit');
    const find =
      `Get-CimInstance Win32_Process -Filter "ParentProcessId=${String(process.pid)}" | ` +
      `Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*job-object.ps1*' } | ` +
      'ForEach-Object { Stop-Process -Id $_.ProcessId -Force }';
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command', find]);
    await exited;
    await expect(group.end()).rejects.toThrow('does not count');
  });
});
