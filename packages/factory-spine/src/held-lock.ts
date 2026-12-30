import { createHash, randomUUID } from 'node:crypto';
import { readlinkSync } from 'node:fs';
import { link, rename, rm } from 'node:fs/promises';
import { hostname, uptime } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

import { PROGRAMS } from 'xype-config';

import type { LockedHow } from '#spine/errors.ts';
import { codeOf, isHeld, lstatIfAny, readIfAny, REMOVE_ALL, writeNew } from '#spine/fs-paths.ts';

/** What a lock says about who wrote it. */
export interface Holder {
  readonly pid: number;
  /** When it began to hold it; undefined in a lock of the form before 2026-12-29. */
  readonly since: number | undefined;
  /** Written in WSL, a container or on another computer, whose processes cannot be seen here. */
  readonly elsewhere: boolean;
}

export type LockState =
  | { readonly kind: 'free' }
  | { readonly kind: 'held'; readonly holder: Holder | undefined; readonly text: string }
  /** Nobody who could have written it is there any more. `text` is what was judged. */
  | { readonly kind: 'abandoned'; readonly text: string };

/** Which processes an id can mean: a container and WSL have their own on the same computer. */
function systemId(): string {
  let space = '';
  try {
    if (process.platform === 'linux') space = readlinkSync('/proc/self/ns/pid');
  } catch {
    // Without /proc the name of the computer has to do.
  }
  const words = `${process.platform} ${hostname()} ${space}`;
  return createHash('sha256').update(words).digest('hex').slice(0, 12);
}

/** Process, time, a random word, the system, and how long the computer had been running. */
function lockText(): string {
  const up = Math.floor(uptime());
  return `${String(process.pid)} ${String(Date.now())} ${randomUUID()} ${systemId()} ${String(up)}\n`;
}

const LOCK = /^(\d{1,10})(?: (\d{1,13}) [\w-]{1,40}(?: ([0-9a-f]{12}) (\d{1,12}))?)?\s*$/;

interface Read {
  readonly holder: Holder;
  /** Seconds the computer had been running. */
  readonly up: number;
}

function parsed(text: string): Read | undefined {
  const [, pid, since, system, up = '0'] = LOCK.exec(text) ?? [];
  if (pid === undefined) return undefined;
  const holder = {
    pid: Number(pid),
    since: since === undefined ? undefined : Number(since),
    elsewhere: system !== undefined && system !== systemId(),
  };
  return { holder, up: Number(up) };
}

function runs(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return codeOf(error) === 'EPERM';
  }
}

/**
 * Whether the process that wrote the lock may still work. Only what is certain counts against
 * it: its id is free, or the computer has been running for a shorter time than it had then. A
 * clock that was set says nothing.
 */
function mayHold({ holder, up }: Read): boolean {
  if (holder.elsewhere) return true;
  return holder.pid > 0 && uptime() >= up && runs(holder.pid);
}

/** What to tell somebody who wanted the lock. */
export function lockedHow(state: LockState): LockedHow {
  if (state.kind === 'abandoned') return 'abandoned';
  return state.kind === 'held' && state.holder?.elsewhere === true ? 'elsewhere' : 'held';
}

export async function lockState(path: string): Promise<LockState> {
  const info = await lstatIfAny(path);
  if (info === undefined) return { kind: 'free' };
  const unknown = { kind: 'held', holder: undefined, text: '' } as const;
  // Something that is no plain file was not written by the factory; nothing removes it.
  if (!info.isFile() || info.size > 200) return unknown;
  let text: string | undefined;
  try {
    text = await readIfAny(path);
  } catch {
    // A scanner holds it for a moment, for example: that says nothing about its owner.
    return unknown;
  }
  if (text === undefined) return { kind: 'free' };
  const read = parsed(text);
  if (read !== undefined) {
    return mayHold(read)
      ? { kind: 'held', holder: read.holder, text }
      : { kind: 'abandoned', text };
  }
  // Not whole while it is being written, and for good when that was cut off.
  const fresh = Date.now() - info.mtimeMs < PROGRAMS.lockWriteMs;
  return fresh ? { ...unknown, text } : { kind: 'abandoned', text };
}

/** Again after a moment while Windows says that another program, a scanner mostly, has the file. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= PROGRAMS.renameTries || !isHeld(error)) throw error;
      await sleep(PROGRAMS.removeWaitMs);
    }
  }
}

const guardOf = (path: string): string => `${path}.guard`;

/**
 * Removes the guard of a program that was cut off while it removed a lock. It is moved away
 * first: whoever moves it has it alone, and puts back one that is not the one it judged.
 */
export async function clearGuard(path: string): Promise<void> {
  const guard = guardOf(path);
  const state = await lockState(guard);
  if (state.kind !== 'abandoned') return;
  const mine = `${guard}.${randomUUID()}`;
  try {
    await patiently(() => rename(guard, mine));
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return;
    throw error;
  }
  if ((await patiently(() => readIfAny(mine))) !== state.text) {
    await patiently(() => link(mine, guard)).catch((error: unknown) => {
      // Somebody has a newer one already. After any other error this one is kept.
      if (codeOf(error) !== 'EEXIST') throw error;
    });
  }
  await rm(mine, REMOVE_ALL);
}

/**
 * Removes the lock that was judged abandoned, and no other. Only one program at a time removes
 * a lock, and nobody makes a new one while the old one is there, so what is read under the
 * guard is what is removed. The guard is a lock itself: however long its program is held up,
 * nobody takes it away. False when somebody else was there before.
 */
export async function removeAbandoned(path: string, text: string): Promise<boolean> {
  await clearGuard(path);
  const busy = new Error('another program removes it');
  const work = async (): Promise<boolean> => {
    if ((await patiently(() => readIfAny(path))) !== text) return false;
    await rm(path, REMOVE_ALL);
    return true;
  };
  return withLock(guardOf(path), () => Promise.resolve(busy), work).catch((error: unknown) => {
    if (error === busy) return false;
    throw error;
  });
}

/**
 * Does `work` while the lock at `path` is this program's. `taken` makes the error when it is
 * somebody's. Afterwards only the own lock is removed, whose text `work` gets.
 */
export async function withLock<T>(
  path: string,
  taken: () => Promise<Error>,
  work: (own: string) => Promise<T>,
): Promise<T> {
  const own = lockText();
  try {
    await writeNew(path, own);
  } catch (error) {
    if (codeOf(error) === 'EEXIST') throw await taken();
    throw error;
  }
  try {
    return await work(own);
  } finally {
    if ((await patiently(() => readIfAny(path))) === own) await rm(path, REMOVE_ALL);
  }
}
