import { useEffect, useMemo, useReducer, useState, useSyncExternalStore } from 'react';

import { followHub } from './follow-hub.ts';
import { LiveQuery, type QueryState } from './live-query.ts';

import type { Hub, LiveItem } from '@/hub/hub.ts';

/** How often each view's data changed; a view reads again when its number moves. */
export interface Changes {
  readonly board: number;
  readonly spending: number;
  readonly cycleTime: number;
  readonly evaluation: number;
  readonly system: number;
  /** One job, or the jobs behind a number. */
  readonly jobs: number;
}

const NOTHING: Changes = { board: 0, spending: 0, cycleTime: 0, evaluation: 0, system: 0, jobs: 0 };

const AFFECTED: Readonly<Record<LiveItem, readonly (keyof Changes)[]>> = {
  // A new stream starts from now: whatever happened before it opened is read again.
  ready: ['board', 'spending', 'cycleTime', 'evaluation', 'system', 'jobs'],
  // Events arrive in any order, and any of them can be the first the hub hears of a job.
  'job.created': ['board', 'system', 'jobs'],
  // A job is evaluated once it ended, and what it did is told before that.
  'job.transition': ['board', 'cycleTime', 'evaluation', 'system', 'jobs'],
  'agent.finished': ['board', 'spending', 'system', 'jobs'],
  'verdict.recorded': ['board', 'jobs'],
  'checks.finished': ['board', 'system', 'jobs'],
  'trouble.recorded': ['board', 'system', 'jobs'],
  'findings.settled': ['board', 'jobs'],
  'answer.checked': ['board', 'jobs'],
};

function countChange(changes: Changes, item: LiveItem): Changes {
  const next = { ...changes };
  for (const view of AFFECTED[item]) next[view] += 1;
  return next;
}

export interface Live {
  readonly changes: Changes;
  /** Undefined until the first stream opened or failed. */
  readonly live: boolean | undefined;
}

/** One stream for the whole dashboard, for as long as the caller is on screen. */
export function useChanges(hub: Hub): Live {
  const [changes, onItem] = useReducer(countChange, NOTHING);
  const [live, onLive] = useState<boolean>();
  useEffect(() => {
    const leave = new AbortController();
    void followHub(hub, { onItem, onLive }, leave.signal);
    return () => {
      leave.abort();
    };
  }, [hub]);
  return { changes, live };
}

export interface LiveAnswer<T> extends QueryState<T> {
  readonly retry: () => void;
}

/** `read` must be stable (`useCallback`): a new one is a new question. */
export function useLiveQuery<T>(
  read: (signal: AbortSignal) => Promise<T>,
  changes: number,
  intervalMs: number,
): LiveAnswer<T> {
  const query = useMemo(() => new LiveQuery(read, intervalMs), [read, intervalMs]);
  useEffect(
    () => () => {
      query.stop();
    },
    [query],
  );
  useEffect(() => {
    query.refresh();
  }, [query, changes]);
  return { ...useSyncExternalStore(query.subscribe, query.state), retry: query.retry };
}
