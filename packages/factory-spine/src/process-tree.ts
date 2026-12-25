import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Looks at most this often, 10 ms apart, whether a killed group is gone. */
const GONE_CHECKS = 100;

/** Ends the process and everything it started (tools, hooks, test runners, servers). */
export function killTree(child: ChildProcess, force: boolean): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    // Once the process has ended its id may already belong to another program, so a
    // dead id is never sent to taskkill. taskkill /F has no gentle first step.
    if (child.exitCode !== null || child.signalCode !== null) return;
    const root = process.env.SystemRoot ?? 'C:\\Windows';
    const taskkill = join(root, 'System32', 'taskkill.exe');
    spawn(taskkill, ['/T', '/F', '/PID', String(child.pid)], {
      stdio: 'ignore',
      windowsHide: true,
      env: { SystemRoot: root },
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
 * watcher, a background job) and waits until it is gone. POSIX only: on Windows the root's
 * id may already belong to another program, so a job object does this there
 * (process-group.ts).
 */
export async function endLeftovers(child: ChildProcess): Promise<void> {
  if (process.platform === 'win32' || child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
    // Signal 0 only asks whether the group still exists; the error ends the wait.
    for (let i = 0; i < GONE_CHECKS; i += 1) {
      await sleep(10);
      process.kill(-child.pid, 0);
    }
  } catch {
    // The group is already gone.
  }
}
