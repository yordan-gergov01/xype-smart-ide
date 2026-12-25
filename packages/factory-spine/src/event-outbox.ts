import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { FactoryError, UnsafePathError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import { codeOf, isHeld, lstatIfAny, readIfAny, renameOver, writeNew } from '#spine/fs-paths.ts';
import type { HubEvent } from '#spine/hub-events.ts';

/** Months of work without the hub; beyond it new events are dropped, never old ones. */
const MAX_WAITING = 10_000;
const MAX_EVENT_BYTES = 4096;
const NAME = /^\d{15}-\d{6}-[0-9a-f-]{36}\.json$/;
/** Added to the name of an event the hub refused, which waits for a newer hub. */
const REFUSED = '.refused';

const HELD_ATTEMPTS = 6;

/**
 * Does `work`, again after a moment while Windows says the file is held: another command
 * may be reading or deleting the same event.
 */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (!isHeld(error)) throw error;
      if (attempt >= HELD_ATTEMPTS) throw new FactoryError('an event file is held open');
      await sleep(20 * attempt);
    }
  }
}

export interface WaitingEvent {
  readonly name: string;
  readonly event: HubEvent;
}

/**
 * Events that the hub does not have yet, one file each, oldest first. They live under the
 * user's XYPE folder, outside every project: a stage's integrity check would take a new
 * file in the job folder for tampering. Several commands may use it at once; an event sent
 * twice is stored once.
 */
export class EventOutbox {
  readonly #home: string;
  readonly #dir: string;
  readonly #max: number;
  #count = 0;

  /** `account` keeps apart the events of different hubs and clients. */
  constructor(xypeHome: string, account: string, { max = MAX_WAITING } = {}) {
    this.#home = join(xypeHome, 'hub-outbox');
    this.#dir = join(this.#home, createHash('sha256').update(account).digest('hex').slice(0, 16));
    this.#max = max;
  }

  /** On disk when it returns, so it survives the end of this process. */
  async add(event: HubEvent): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    if ((await this.#all()).length >= this.#max) {
      throw new FactoryError('too many events wait for the hub');
    }
    this.#count += 1;
    const place = `${String(Date.now()).padStart(15, '0')}-${String(this.#count).padStart(6, '0')}`;
    const path = join(this.#dir, `${place}-${event.event_id}.json`);
    // Renamed into place, so a reader never sees half an event.
    await writeNew(`${path}.tmp`, JSON.stringify(event));
    await renameOver(`${path}.tmp`, path);
  }

  async counts(): Promise<{ readonly waiting: number; readonly refused: number }> {
    const all = await this.#all();
    const waiting = all.filter((name) => NAME.test(name)).length;
    return { waiting, refused: all.length - waiting };
  }

  /** The oldest events, at most `limit`; a file that holds no event is removed. */
  async oldest(limit: number): Promise<readonly WaitingEvent[]> {
    const found: WaitingEvent[] = [];
    for (const name of await this.#names()) {
      if (found.length >= limit) break;
      const path = join(this.#dir, name);
      // Anything but a plain file is not ours; it stays, and holds nothing back.
      if ((await patiently(() => lstatIfAny(path)))?.isFile() !== true) continue;
      const event = await patiently(() => this.#read(path));
      if (event === undefined) await this.remove([name]);
      else found.push({ name, event });
    }
    return found;
  }

  async remove(names: readonly string[]): Promise<void> {
    for (const name of names) {
      await patiently(() => rm(join(this.#dir, name), { force: true }));
    }
  }

  /** Keeps events the hub refused out of the way of the others. */
  setAside(names: readonly string[]): Promise<void> {
    return this.#rename(names, (name) => `${name}${REFUSED}`);
  }

  /** Lets the refused events wait again, in their old places. */
  async takeBack(): Promise<void> {
    const refused = (await this.#all()).filter((name) => name.endsWith(REFUSED));
    await this.#rename(refused, (name) => name.slice(0, -REFUSED.length));
  }

  async #rename(names: readonly string[], to: (name: string) => string): Promise<void> {
    for (const name of names) {
      const move = (): Promise<void> => rename(join(this.#dir, name), join(this.#dir, to(name)));
      await patiently(move).catch((error: unknown) => {
        // Another command dealt with it first.
        if (codeOf(error) !== 'ENOENT') throw error;
      });
    }
  }

  async #names(): Promise<readonly string[]> {
    return (await this.#all()).filter((name) => NAME.test(name));
  }

  /** The waiting and the refused events, oldest first. */
  async #all(): Promise<readonly string[]> {
    for (const dir of [this.#home, this.#dir]) {
      const info = await lstatIfAny(dir);
      if (info === undefined) return [];
      if (info.isSymbolicLink() || !info.isDirectory()) throw new UnsafePathError(dir);
    }
    const names = await readdir(this.#dir);
    return names.filter((name) => NAME.test(name.replace(REFUSED, ''))).sort();
  }

  /** The hub checks every field again, so here only the shape of a file matters. */
  async #read(path: string): Promise<HubEvent | undefined> {
    const info = await lstatIfAny(path);
    if (info?.isFile() !== true || info.size > MAX_EVENT_BYTES) return undefined;
    try {
      const value: unknown = JSON.parse((await readIfAny(path)) ?? '');
      return isRecord(value) && typeof value.event_id === 'string'
        ? (value as unknown as HubEvent)
        : undefined;
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    }
  }
}
