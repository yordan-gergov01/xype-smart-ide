import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  FactoryError,
  JobExistsError,
  JobFileInvalidError,
  JobLockedError,
  JobNotFoundError,
  UnsafePathError,
} from '#spine/errors.ts';
import { MAX_JOB_FILE_BYTES, assertValidJob, parseJob, serializeJob } from '#spine/job-file.ts';
import { assertJobId, byAge, isJobId, type Job } from '#spine/job.ts';
import type { JobStore } from '#spine/job-store.ts';

export type Rename = (from: string, to: string) => Promise<void>;

export interface FsJobStoreOptions {
  /** Replaced in tests to simulate a file held open by another program. */
  readonly rename?: Rename;
  readonly retryDelayMs?: number;
}

/** Windows refuses a rename over a file that a scanner or editor holds open for a moment. */
const RETRYABLE = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_ATTEMPTS = 5;

function codeOf(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

/** Creates `path` exclusively (never through an existing file or link) and writes `text`. */
async function writeNew(path: string, text: string): Promise<void> {
  const handle = await open(path, 'wx');
  try {
    await handle.writeFile(text, 'utf8');
  } catch (error) {
    await handle.close();
    await rm(path, { force: true });
    throw error;
  }
  await handle.close();
}

/**
 * Jobs as `<root>/.factory/jobs/<id>/job.json`. `.factory`, `jobs` and each job folder must
 * be real folders and `job.json` a real file, never links. Writes go to a new, uniquely
 * named temporary file that is renamed over `job.json`; `create` and `update` hold
 * `job.lock` (created exclusively) for the whole read-change-write, so two processes
 * cannot fork a job.
 */
export class FsJobStore implements JobStore {
  readonly #dirs: readonly string[];
  readonly #rename: Rename;
  readonly #retryDelayMs: number;

  constructor(root: string, options: FsJobStoreOptions = {}) {
    this.#dirs = [join(root, '.factory'), join(root, '.factory', 'jobs')];
    this.#rename = options.rename ?? rename;
    this.#retryDelayMs = options.retryDelayMs ?? 50;
  }

  async create(job: Job): Promise<void> {
    await this.#folders(job.id, true);
    await this.#locked(job.id, async () => {
      if ((await this.#read(job.id)) !== undefined) {
        throw new JobExistsError(job.id);
      }
      await this.#write(job.id, job);
    });
  }

  async get(id: string): Promise<Job> {
    const job = await this.#read(id);
    if (job === undefined) {
      throw new JobNotFoundError(id);
    }
    return job;
  }

  async list(): Promise<readonly Job[]> {
    if (!(await this.#folders(undefined, false))) return [];
    const names = await readdir(this.#jobsDir());
    const jobs = await Promise.all(names.filter(isJobId).map((id) => this.#read(id)));
    return jobs.filter((job) => job !== undefined).sort(byAge);
  }

  async update(id: string, change: (job: Job) => Job): Promise<Job> {
    await this.get(id);
    return this.#locked(id, async () => {
      const next = change(await this.get(id));
      await this.#write(id, next);
      return next;
    });
  }

  #jobsDir(): string {
    return this.#dirs[1] ?? '';
  }

  #dirOf(id: string): string {
    return join(this.#jobsDir(), assertJobId(id));
  }

  /**
   * Checks that every folder on the way to a job is a real folder; creates missing ones
   * when asked. Returns false when one is missing and `create` is false.
   */
  async #folders(id: string | undefined, create: boolean): Promise<boolean> {
    const dirs = id === undefined ? this.#dirs : [...this.#dirs, this.#dirOf(id)];
    for (const dir of dirs) {
      const info = await lstat(dir).catch((error: unknown) => {
        if (codeOf(error) === 'ENOENT') return undefined;
        throw error;
      });
      if (info === undefined) {
        if (!create) return false;
        await mkdir(dir).catch((error: unknown) => {
          throw codeOf(error) === 'ENOENT'
            ? new FactoryError(`${dir}: no such project folder`)
            : error;
        });
      } else if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new UnsafePathError(dir);
      }
    }
    return true;
  }

  async #read(id: string): Promise<Job | undefined> {
    if (!(await this.#folders(id, false))) return undefined;
    const path = join(this.#dirOf(id), 'job.json');
    const info = await lstat(path).catch((error: unknown) => {
      if (codeOf(error) === 'ENOENT') return undefined;
      throw error;
    });
    if (info === undefined) return undefined;
    if (info.isSymbolicLink() || !info.isFile()) throw new UnsafePathError(path);
    if (info.size > MAX_JOB_FILE_BYTES) throw new JobFileInvalidError(path, 'too large');
    const job = parseJob(await readFile(path, 'utf8'), path);
    if (job.id !== id) throw new JobFileInvalidError(path, `holds ${job.id}, not ${id}`);
    return job;
  }

  async #write(id: string, job: Job): Promise<void> {
    if (job.id !== id) {
      throw new JobFileInvalidError(join(this.#dirOf(id), 'job.json'), `would hold ${job.id}`);
    }
    const dir = this.#dirOf(id);
    assertValidJob(job, join(dir, 'job.json'));
    const temp = join(dir, `job.json.${String(process.pid)}.${randomUUID()}.tmp`);
    await writeNew(temp, serializeJob(job));
    try {
      await this.#renameWithRetry(temp, join(dir, 'job.json'));
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  async #renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.#rename(from, to);
        return;
      } catch (error) {
        if (attempt >= RENAME_ATTEMPTS || !RETRYABLE.has(codeOf(error) ?? '')) throw error;
        await sleep(this.#retryDelayMs * attempt);
      }
    }
  }

  async #locked<T>(id: string, work: () => Promise<T>): Promise<T> {
    const lockPath = join(this.#dirOf(id), 'job.lock');
    try {
      await writeNew(lockPath, `${String(process.pid)}\n`);
    } catch (error) {
      if (codeOf(error) === 'EEXIST') throw new JobLockedError(id, lockPath);
      throw error;
    }
    try {
      return await work();
    } finally {
      await rm(lockPath, { force: true });
    }
  }
}
