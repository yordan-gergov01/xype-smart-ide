import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { DOCUMENTS } from 'xype-config';

import { JobLockedError, UnsafePathError } from '#spine/errors.ts';
import { lstatIfAny, readIfAny, renameOver, writeNew } from '#spine/fs-paths.ts';
import { lockedHow, lockState, withLock, type LockState } from '#spine/held-lock.ts';
import { assertJobId } from '#spine/job.ts';

/** Lowercase names in lowercase folders: no `..`, no absolute paths, no drive letters. */
const NAME = /^[a-z0-9][a-z0-9.-]*(\/[a-z0-9][a-z0-9.-]*)*$/;

/**
 * The files of one job next to `job.json`: stage outputs, the base copy of the overlay,
 * prompts and run metadata. Every folder on the way must be a real folder and every file
 * a real file, never a link; writes replace a file through a new temporary file.
 */
export class JobFolder {
  readonly #root: string;
  readonly #jobs: string;

  constructor(root: string) {
    this.#root = root;
    this.#jobs = join(root, '.factory', 'jobs');
  }

  /** The job's folder. */
  dir(id: string): string {
    return join(this.#jobs, assertJobId(id));
  }

  /** The absolute path of a job file (for `--append-system-prompt-file` and the gate). */
  path(id: string, name: string): string {
    return join(this.#jobs, assertJobId(id), ...checkedName(name).split('/'));
  }

  async write(id: string, name: string, text: string): Promise<string> {
    const path = await this.#prepare(id, name);
    const temp = `${path}.${randomUUID()}.tmp`;
    await writeNew(temp, text);
    await renameOver(temp, path);
    return path;
  }

  async append(id: string, name: string, line: string): Promise<void> {
    await appendFile(await this.#prepare(id, name), `${line}\n`);
  }

  /** The file's text, or undefined when there is none. */
  async read(id: string, name: string): Promise<string | undefined> {
    const path = this.path(id, name);
    await this.#folders(id, name, false);
    const info = await lstatIfAny(path);
    if (info === undefined) return undefined;
    if (info.isSymbolicLink() || !info.isFile() || info.size > DOCUMENTS.maxJobRead) {
      throw new UnsafePathError(path);
    }
    return readIfAny(path);
  }

  /** Removes a sub-folder of the job (never through a link); nothing when it is absent. */
  async removeDir(id: string, name: string): Promise<void> {
    const path = this.path(id, name);
    await this.#folders(id, name, false);
    const info = await lstatIfAny(path);
    if (info === undefined) return;
    if (info.isSymbolicLink() || !info.isDirectory()) throw new UnsafePathError(path);
    await rm(path, { recursive: true, force: true });
  }

  /** Whether somebody holds `<name>`, or left it behind. */
  async lock(id: string, name: string): Promise<LockState> {
    const path = this.path(id, name);
    await this.#folders(id, name, false);
    return lockState(path);
  }

  /** Holds `<name>` (created exclusively) while `work` runs, so two runs never interleave. */
  async locked<T>(id: string, name: string, work: () => Promise<T>): Promise<T> {
    const path = await this.#prepare(id, name);
    const taken = async (): Promise<Error> =>
      new JobLockedError(id, path, lockedHow(await lockState(path)));
    return withLock(path, taken, work);
  }

  async #prepare(id: string, name: string): Promise<string> {
    const path = this.path(id, name);
    await this.#folders(id, name, true);
    const info = await lstatIfAny(path);
    if (info !== undefined && (info.isSymbolicLink() || !info.isFile())) {
      throw new UnsafePathError(path);
    }
    return path;
  }

  /** Checks (and when asked creates) `.factory`, `jobs`, the job folder and sub-folders. */
  async #folders(id: string, name: string, create: boolean): Promise<void> {
    const parts = name.split('/').slice(0, -1);
    let dir = this.#root;
    for (const part of ['.factory', 'jobs', assertJobId(id), ...parts]) {
      dir = join(dir, part);
      const info = await lstatIfAny(dir);
      if (info === undefined) {
        if (!create) return;
        await mkdir(dir);
      } else if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new UnsafePathError(dir);
      }
    }
  }
}

function checkedName(name: string): string {
  if (!NAME.test(name)) throw new UnsafePathError(name);
  return name;
}
