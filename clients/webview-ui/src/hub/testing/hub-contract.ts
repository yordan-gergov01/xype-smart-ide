import { describe, expect, it, vi } from 'vitest';

import {
  HubUnavailableError,
  NotFoundError,
  SignedOutError,
  SignInRefusedError,
} from '@/hub/errors.ts';
import type { EventType, Hub, LiveItem } from '@/hub/hub.ts';
import {
  SAMPLE_ASKED,
  SAMPLE_BOARD,
  SAMPLE_CREDENTIALS,
  SAMPLE_CYCLE_TIME,
  SAMPLE_EVALUATION,
  SAMPLE_JOBS,
  SAMPLE_PERIOD,
  SAMPLE_RECORD,
  SAMPLE_SPENDING,
  SAMPLE_SYSTEM,
} from './samples.ts';

/** A hub that answers the samples, and the levers a test needs on the other side. */
export interface HubWorld {
  readonly hub: Hub;
  emit(type: EventType): void;
  /** Ends every open stream, as the hub does when a token expires. */
  dropStreams(): void;
  /** An admin disabled the person. */
  revoke(): void;
  setDown(down: boolean): void;
}

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `Hub` must have; `make` builds one that is signed out. */
export function hubContract(name: string, make: () => Promise<HubWorld>): void {
  describe(`Hub contract: ${name}`, () => {
    sessionContract(make);
    jobContract(make);
    failureContract(make);
    streamContract(make);
  });
}

async function signedIn(make: () => Promise<HubWorld>): Promise<HubWorld> {
  const world = await make();
  await world.hub.signIn(SAMPLE_CREDENTIALS);
  return world;
}

function sessionContract(make: () => Promise<HubWorld>): void {
  it('signs in and out, and tells who listens', async () => {
    const { hub } = await make();
    const listener = vi.fn();
    const stop = hub.onSession(listener);
    expect(hub.signedIn()).toBe(false);
    await hub.signIn(SAMPLE_CREDENTIALS);
    expect([hub.signedIn(), listener.mock.calls.length]).toEqual([true, 1]);
    hub.signOut();
    expect([hub.signedIn(), listener.mock.calls.length]).toEqual([false, 2]);
    stop();
    await hub.signIn(SAMPLE_CREDENTIALS);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('refuses wrong credentials and stays signed out', async () => {
    const { hub } = await make();
    const wrong = { ...SAMPLE_CREDENTIALS, clientSecret: 'wrong' };
    await expect(hub.signIn(wrong)).rejects.toBeInstanceOf(SignInRefusedError);
    expect(hub.signedIn()).toBe(false);
  });

  it('signing out wins over a sign-in still under way', async () => {
    const { hub } = await make();
    const late = hub.signIn(SAMPLE_CREDENTIALS);
    hub.signOut();
    await expect(late).rejects.toBeInstanceOf(SignedOutError);
    expect(hub.signedIn()).toBe(false);
  });

  it('answers the board and every report', async () => {
    const { hub } = await signedIn(make);
    await expect(hub.board(live())).resolves.toEqual(SAMPLE_BOARD);
    await expect(hub.spending(SAMPLE_PERIOD, live())).resolves.toEqual(SAMPLE_SPENDING);
    await expect(hub.cycleTime(SAMPLE_PERIOD, live())).resolves.toEqual(SAMPLE_CYCLE_TIME);
    await expect(hub.evaluation(SAMPLE_ASKED, live())).resolves.toEqual(SAMPLE_EVALUATION);
    await expect(hub.system(SAMPLE_ASKED, live())).resolves.toEqual(SAMPLE_SYSTEM);
  });
}

function jobContract(make: () => Promise<HubWorld>): void {
  it('answers the jobs behind a number, and one job with all its history', async () => {
    const { hub } = await signedIn(make);
    const asked = { ...SAMPLE_ASKED, measure: 'checks_first', hit: 'false' };
    await expect(hub.jobsBehind('evaluation', asked, live())).resolves.toEqual(SAMPLE_JOBS);
    await expect(hub.job(SAMPLE_RECORD.job.id, live())).resolves.toEqual(SAMPLE_RECORD);
  });

  it('says that there is no such job, which is not a hub that fails', async () => {
    const { hub } = await signedIn(make);
    const other = '00000000-0000-4000-8000-000000000000';
    await expect(hub.job(other, live())).rejects.toBeInstanceOf(NotFoundError);
  });
}

function failureContract(make: () => Promise<HubWorld>): void {
  it('answers nothing without a session', async () => {
    const { hub } = await make();
    await expect(hub.board(live())).rejects.toBeInstanceOf(SignedOutError);
    await expect(hub.follow(live())[Symbol.asyncIterator]().next()).rejects.toBeInstanceOf(
      SignedOutError,
    );
  });

  it('ends the session when the hub no longer accepts the person', async () => {
    const world = await signedIn(make);
    const listener = vi.fn();
    world.hub.onSession(listener);
    world.revoke();
    await expect(world.hub.board(live())).rejects.toBeInstanceOf(SignedOutError);
    expect([world.hub.signedIn(), listener.mock.calls.length]).toEqual([false, 1]);
  });

  it('keeps the session while the hub is unavailable', async () => {
    const world = await signedIn(make);
    world.setDown(true);
    await expect(world.hub.board(live())).rejects.toBeInstanceOf(HubUnavailableError);
    world.setDown(false);
    await expect(world.hub.board(live())).resolves.toEqual(SAMPLE_BOARD);
  });

  it('fails with the reason of an aborted signal', async () => {
    const { hub } = await signedIn(make);
    const reason = new Error('left the page');
    await expect(hub.board(AbortSignal.abort(reason))).rejects.toBe(reason);
  });
}

function streamContract(make: () => Promise<HubWorld>): void {
  it('streams ready, then every event, until the hub ends the stream', async () => {
    const world = await signedIn(make);
    const items: LiveItem[] = [];
    for await (const item of world.hub.follow(live())) {
      items.push(item);
      if (item === 'ready') world.emit('job.created');
      if (item === 'job.created') world.emit('agent.finished');
      if (item === 'agent.finished') world.dropStreams();
    }
    expect(items).toEqual(['ready', 'job.created', 'agent.finished']);
  });

  it('stops a stream with the reason of the aborted signal', async () => {
    const { hub } = await signedIn(make);
    const leave = new AbortController();
    const stream = hub.follow(leave.signal)[Symbol.asyncIterator]();
    await expect(stream.next()).resolves.toMatchObject({ value: 'ready' });
    const next = stream.next();
    const reason = new Error('left the page');
    leave.abort(reason);
    await expect(next).rejects.toBe(reason);
  });
}
