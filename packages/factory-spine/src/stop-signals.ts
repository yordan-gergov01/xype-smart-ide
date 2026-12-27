/** How long the clean-up after a stop may take before another Ctrl+C ends the process. */
export const PATIENCE_MS = 60_000;

const FORCED = 130;

export interface StopActions {
  /** Aborts the running stage; the command then cleans up and returns by itself. */
  readonly abort: () => void;
  readonly say: (text: string) => void;
  readonly end: (code: number) => void;
  /** Milliseconds of a clock that never goes back. */
  readonly now: () => number;
}

/**
 * What to do on each Ctrl+C or SIGTERM. The first one stops the running stage. After it the
 * spine still compares the project and gives the job free, which takes seconds: ending the
 * process there would leave the job marked as running, so an impatient second Ctrl+C only
 * says that the stop is under way. One after `PATIENCE_MS` ends a clean-up that hangs.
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
    const left = PATIENCE_MS - (now() - since);
    if (left > 0) {
      const seconds = String(Math.ceil(left / 1000));
      say(`Still stopping; please wait. If it still hangs in ${seconds} s, press Ctrl+C again.`);
      return;
    }
    say('Ended before the clean-up was done. If a lock stayed behind, the next command names it.');
    end(FORCED);
  };
}
