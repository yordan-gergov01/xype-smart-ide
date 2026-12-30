import { PROGRAMS } from 'xype-config';

/**
 * Ends this program at once. `process.exit` first waits for file calls that are under way, and
 * one that hangs is why the program is ended; its lock would go on naming a live process.
 */
export function endNow(): void {
  process.kill(process.pid, 'SIGKILL');
}

export interface StopActions {
  /** Aborts the running stage; the command then cleans up and returns by itself. */
  readonly abort: () => void;
  readonly say: (text: string) => void;
  readonly end: () => void;
  /** Milliseconds of a clock that never goes back. */
  readonly now: () => number;
}

/**
 * What to do on each Ctrl+C or SIGTERM. The first one stops the running stage. After it the
 * spine still compares the project and gives the job free, which takes seconds: ending the
 * process there would leave the job marked as running, so an impatient second Ctrl+C only
 * says that the stop is under way. One after `PROGRAMS.patienceMs` ends a clean-up that hangs.
 */
export function stopHandler({ abort, say, end, now }: StopActions): () => void {
  let since: number | undefined;
  return () => {
    if (since === undefined) {
      since = now();
      say('Stopping, then cleaning up. Please wait: this can take up to a minute.');
      abort();
      return;
    }
    const left = PROGRAMS.patienceMs - (now() - since);
    if (left > 0) {
      const seconds = String(Math.ceil(left / 1000));
      say(`Still stopping; please wait. If it still hangs in ${seconds} s, stop it once more.`);
      return;
    }
    say('Ended before the clean-up was done. If a lock stayed behind, the next command names it.');
    end();
  };
}
