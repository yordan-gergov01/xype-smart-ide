import { DASHBOARD } from 'xype-config';

import { HubBusyError, SignedOutError } from '@/hub/errors.ts';
import type { Hub, LiveItem } from '@/hub/hub.ts';

export interface Follower {
  onItem(item: LiveItem): void;
  /** False while the stream is broken; the hub's regular endings do not count. */
  onLive(live: boolean): void;
}

/**
 * Follows the hub until the signal aborts or the session ends, reopening the stream each
 * time it stops. A stream that was up for a while is reopened at once; one that keeps
 * failing waits longer each time.
 */
export async function followHub(hub: Hub, follower: Follower, signal: AbortSignal): Promise<void> {
  const left = () => signal.aborted;
  let failures = 0;
  while (!left()) {
    let readyAt = Infinity;
    let atLeast = 0;
    try {
      for await (const item of hub.follow(signal)) {
        if (item === 'ready') {
          readyAt = Date.now();
          follower.onLive(true);
        }
        follower.onItem(item);
      }
    } catch (error) {
      if (left() || error instanceof SignedOutError) return;
      if (error instanceof HubBusyError) atLeast = error.retryAfterMs;
    }
    failures = Date.now() - readyAt >= DASHBOARD.steadyMs ? 0 : failures + 1;
    if (failures > 0) follower.onLive(false);
    await pause(Math.max(atLeast, waitAfter(failures)), signal);
  }
}

/** Up to a third is random, so tabs do not return together after an outage. */
function waitAfter(failures: number): number {
  const wait = Math.min(DASHBOARD.maxWaitMs, DASHBOARD.followRetryMs * 2 ** failures);
  return wait * (1 - Math.random() / 3);
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      done();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
    if (signal.aborted) finish();
  });
}
