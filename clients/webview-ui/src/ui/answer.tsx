import { useLayoutEffect, useRef, type ReactNode } from 'react';

import { HubBusyError, InvalidAnswerError, NotFoundError, type HubError } from '@/hub/errors.ts';
import type { LiveAnswer } from '@/live/use-live.ts';

interface AnswerProps<T> {
  readonly answer: LiveAnswer<T>;
  readonly children: (value: T) => ReactNode;
}

/** Loading, failed, or the answer; an older answer stays on screen when a newer one fails. */
export function Answer<T>({ answer, children }: AnswerProps<T>) {
  const { value, error, loading, retry } = answer;
  return (
    <>
      {error !== undefined && (
        <Notice error={error} outdated={value !== undefined} trying={loading} onRetry={retry} />
      )}
      {value !== undefined && children(value)}
      {value === undefined && error === undefined && (
        <p className="quiet" role="status">
          Loading…
        </p>
      )}
    </>
  );
}

interface NoticeProps {
  readonly error: HubError;
  readonly outdated: boolean;
  readonly trying: boolean;
  readonly onRetry: () => void;
}

function Notice({ error, outdated, trying, onRetry }: NoticeProps) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const own = button.current;
    return () => {
      // The button goes away with the problem; keyboard focus must not go with it.
      if (document.activeElement === own) document.querySelector('main')?.focus();
    };
  }, []);
  return (
    <div className="notice">
      <p role="alert">
        {explain(error)}
        {outdated && ' What you see may be out of date.'}
      </p>
      <button ref={button} type="button" aria-disabled={trying} onClick={onRetry}>
        {trying ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  );
}

export function explain(error: HubError): string {
  if (error instanceof NotFoundError) return 'There is no such job.';
  if (error instanceof HubBusyError) return 'The hub gets too many requests right now.';
  if (error instanceof InvalidAnswerError) {
    return 'The hub’s answer was not understood. This page may be older or newer than the hub.';
  }
  return 'The hub cannot be reached, or could not answer in time.';
}
