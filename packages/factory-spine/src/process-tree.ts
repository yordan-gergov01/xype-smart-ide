import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

/** Ends the process and everything it started (tools, hooks, test runners, servers). */
export function killTree(child: ChildProcess, force: boolean): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    // Once the process has ended its id may already belong to another program, so a
    // dead id is never sent to taskkill. taskkill /F has no gentle first step.
    if (child.exitCode !== null || child.signalCode !== null) return;
    const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    spawn(taskkill, ['/T', '/F', '/PID', String(child.pid)], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => {
      child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }
}

/**
 * After a run has settled, ends whatever its process group left behind (a server, a
 * watcher, a background job). POSIX only: on Windows the root's id may already belong to
 * another program, so leftovers there are a known gap (ADR-0044 amendment).
 */
export function endLeftovers(child: ChildProcess): void {
  if (process.platform === 'win32' || child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // The group is already gone.
  }
}
