// Starts a step's program from inside the step's Windows job (process-group.ts): it waits
// until the spine has put this process into the job, so everything the program starts, from
// its first moment, is in it too. Input, when there is any, goes straight to the program.
// Usage: node launch.ts <file> [args...], with an IPC channel.
import { spawn } from 'node:child_process';

const [file = '', ...args] = process.argv.slice(2);

process.once('message', () => {
  const child = spawn(file, args, { stdio: 'inherit', windowsHide: true });
  child.once('error', (error: NodeJS.ErrnoException) => {
    process.send?.({ failed: error.code ?? error.name }, () => process.exit(1));
  });
  child.once('exit', (code) => process.exit(code ?? 1));
});
// The spine is gone.
process.once('disconnect', () => process.exit(1));
