import { createHash, randomBytes } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { JIRA } from 'xype-config';

import { FactoryError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import { codeOf, readIfAny, replaceFile } from '#spine/fs-paths.ts';
import { lockState, removeAbandoned, withLock } from '#spine/held-lock.ts';
import { assertJobId, type Job } from '#spine/job.ts';

/** What the factory knows about what a job's ticket shows. */
export interface Remembered {
  /** Another job about the same ticket, in a folder made anew, has another time. */
  readonly createdAt: string;
  /** Random and only this job's: what stands at the ticket is found by it. */
  readonly mark: string;
  /** The digest of the site the ticket is at; another Jira can have the same key. */
  readonly site: string;
  /** The status the factory gave the ticket last, or found there when it wanted to give it. */
  readonly status?: string | undefined;
  /** The status it was about to give: the answer to a move can get lost. */
  readonly moving?: string | undefined;
  /** The id of the job's comment. */
  readonly comment?: string | undefined;
  /** The digest of what was last brought to the ticket; another one than now: there is news. */
  readonly shown?: string | undefined;
  /** Some of that was refused; only a person's word makes the factory try again. */
  readonly refused?: boolean | undefined;
  /** The digest of the ticket's text as the person, or the last look, read it. */
  readonly read?: string | undefined;
  /** Somebody closed the ticket, and the person was told. */
  readonly closed?: boolean | undefined;
  /** It could not be read any more, and the person was told. */
  readonly unread?: boolean | undefined;
  /** The number of the last change the hub told of that was looked at. */
  readonly told?: number | undefined;
}

export type Noted = Partial<Omit<Remembered, 'createdAt' | 'mark' | 'site'>>;

const MARK = /^[0-9a-f]{32}$/;
const TEXTS = ['status', 'moving', 'comment', 'shown', 'read'] as const;
const FLAGS = ['refused', 'closed', 'unread'] as const;

function parsed(raw: string): Remembered | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { createdAt, mark, site, told } = value;
  if (typeof createdAt !== 'string' || typeof site !== 'string') return undefined;
  if (typeof mark !== 'string' || !MARK.test(mark)) return undefined;
  const known = value;
  return {
    createdAt,
    mark,
    site,
    ...(typeof told === 'number' && { told }),
    ...Object.fromEntries(
      TEXTS.flatMap((name) => (typeof known[name] === 'string' ? [[name, known[name]]] : [])),
    ),
    ...Object.fromEntries(FLAGS.flatMap((name) => (known[name] === true ? [[name, true]] : []))),
  };
}

/** Somebody else is at this ticket for longer than one waits. */
export class TicketBusyError extends FactoryError {
  override name = 'TicketBusyError';
}

/** A disk that is full or a file that is held must not end a command whose work is done. */
async function onDisk<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof FactoryError || codeOf(error) === undefined) throw error;
    throw new FactoryError('what the factory remembers about its tickets cannot be kept on disk');
  }
}

/**
 * One small file per job under the person's XYPE folder, outside the project: a new file in
 * the job's folder would look like tampering. Only `create` begins one, so a job whose folder
 * came with somebody's repository has none, and nothing is written for it.
 */
export class TicketMemory {
  readonly #dir: string;

  private constructor(dir: string) {
    this.#dir = dir;
  }

  /** The same for every way to write the project's path. */
  static open(xypeHome: string, root: string): Promise<TicketMemory> {
    return onDisk(async () => {
      const project = createHash('sha256')
        .update(await realpath(root))
        .digest('hex');
      return new TicketMemory(join(xypeHome, 'jira', project.slice(0, 16)));
    });
  }

  /** A job a person just started here, from the text with the digest `read`. */
  begin({ id, createdAt }: Job, site: string, read: string): Promise<void> {
    const mark = randomBytes(16).toString('hex');
    return this.#save(id, { createdAt, mark, site, read });
  }

  /** Undefined when nothing is known about this very job. */
  read(job: Job): Promise<Remembered | undefined> {
    return onDisk(async () => {
      const raw = await readIfAny(this.#file(job.id));
      const known = raw === undefined ? undefined : parsed(raw);
      return known?.createdAt === job.createdAt ? known : undefined;
    });
  }

  async note(job: Job, change: Noted): Promise<void> {
    const known = await this.read(job);
    if (known !== undefined) await this.#save(job.id, { ...known, ...change });
  }

  /** One command at a time works on a ticket; TicketBusyError after a while of waiting. */
  async locked<T>(id: string, work: () => Promise<T>): Promise<T> {
    const lock = `${this.#file(id)}.lock`;
    await onDisk(() => mkdir(this.#dir, { recursive: true }));
    for (let waited = 0; ; waited += JIRA.lockStepMs) {
      try {
        return await onDisk(() => this.#withLock(lock, work));
      } catch (error) {
        if (!(error instanceof TicketBusyError) || waited >= JIRA.lockMs) throw error;
        await sleep(JIRA.lockStepMs);
      }
    }
  }

  async #withLock<T>(lock: string, work: () => Promise<T>): Promise<T> {
    const state = await lockState(lock);
    if (state.kind === 'abandoned') await removeAbandoned(lock, state.text);
    const taken = (): Promise<Error> =>
      Promise.resolve(new TicketBusyError('another command is at this ticket'));
    return withLock(lock, taken, work);
  }

  #save(id: string, known: Remembered): Promise<void> {
    return onDisk(async () => {
      await mkdir(this.#dir, { recursive: true });
      await replaceFile(this.#file(id), `${JSON.stringify(known)}\n`);
    });
  }

  #file(id: string): string {
    return join(this.#dir, `${assertJobId(id)}.json`);
  }
}
