import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { uptime } from 'node:os';
import { join } from 'node:path';

import type { FactoryWiring } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { codeOf, lstatIfAny, writeNew } from '#spine/fs-paths.ts';
import { modelsFile } from '#spine/model-choice.ts';
import type { Worktrees } from '#spine/worktrees.ts';

/** A night a person watched to its end; and nights they let run without a question. */
export type Consent = 'watched' | 'unattended';

/** The explorer's folder of a project; the integrity check of a job watches the consent. */
export const exploreFolder = (xypeHome: string, project: string): string =>
  join(xypeHome, 'explore', project);
const consentFile = (folder: string): string => join(folder, 'unattended');

/**
 * What the integrity check watches: also the consent and the person's models. The project's
 * code could forge both, for example to have its work reviewed by a weaker model.
 */
export function watchedBy(
  wiring: Pick<FactoryWiring, 'watch' | 'xypeHome'>,
  trees: Worktrees,
): ReadonlyMap<string, string> {
  const consent = consentFile(exploreFolder(wiring.xypeHome, trees.key));
  return new Map([
    ...wiring.watch,
    ['xype/explore-unattended', consent],
    ['xype/models', modelsFile(wiring.xypeHome, trees.key)],
  ]);
}

/** A night may take four hours, and then creates its issues. */
const MAX_LOCK_MS = 5 * 60 * 60 * 1000;
const WRITING_MS = 60_000;

/** Windows keeps a file that a scanner reads; Node repeats only a recursive removal. */
const RETRIED = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;

const textOf = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');

/** Whether the process that wrote the lock can still be the one that runs under that id. */
function holds(lock: string): boolean {
  const [pid = '', since = ''] = lock.split(' ');
  const age = Date.now() - Number(since);
  if (!/^\d+$/.test(pid) || !(age >= 0 && age < Math.min(MAX_LOCK_MS, uptime() * 1000))) {
    return false;
  }
  try {
    return process.kill(Number(pid), 0);
  } catch (error) {
    return codeOf(error) === 'EPERM';
  }
}

const running = (): FactoryError => new FactoryError('the explorer runs already');

/** What the explorer keeps about a project between nights, outside the repository. */
export class ExploreState {
  readonly folder: string;
  /** What the person agrees to: repository, address, limits and instructions. */
  readonly #digest: string;
  /** What this process wrote into the lock. */
  #own = '';

  constructor(folder: string, digest: string) {
    this.folder = folder;
    this.#digest = digest;
  }

  /**
   * Whether the person gave this consent for exactly these settings. One given for others is
   * deleted, so it does not come back when the settings do.
   */
  async has(consent: Consent): Promise<boolean> {
    const path = join(this.folder, consent);
    const given = (await textOf(path)).trim();
    if (given !== '' && given !== this.#digest) await rm(path, RETRIED);
    return given === this.#digest;
  }

  async give(consent: Consent): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    await writeFile(join(this.folder, consent), `${this.#digest}\n`);
  }

  async take(consent: Consent): Promise<void> {
    await rm(join(this.folder, consent), RETRIED);
  }

  /** Whether this process still holds the lock; one that waited for hours may have lost it. */
  async holdsLock(): Promise<boolean> {
    return this.#own !== '' && (await textOf(join(this.folder, 'lock'))) === this.#own;
  }

  /** Holds the project's lock while `work` runs; one that a cut-off night left is replaced. */
  async locked<T>(work: () => Promise<T>): Promise<T> {
    await mkdir(this.folder, { recursive: true });
    const lock = join(this.folder, 'lock');
    const own = `${String(process.pid)} ${String(Date.now())} ${randomUUID()}\n`;
    this.#own = own;
    await this.#clearStale(lock);
    try {
      await writeNew(lock, own);
    } catch (error) {
      if (codeOf(error) === 'EEXIST') throw running();
      throw error;
    }
    try {
      return await work();
    } finally {
      if ((await textOf(lock)) === own) await rm(lock, { force: true });
    }
  }

  /** Moves a stale lock away first, so of two that saw it only one goes on. */
  async #clearStale(lock: string): Promise<void> {
    const info = await lstatIfAny(lock);
    if (info === undefined) return;
    const seen = await textOf(lock);
    // Empty while it is being written, and for good when that was cut off.
    if (seen === '' ? Date.now() - info.mtimeMs < WRITING_MS : holds(seen)) throw running();
    const moved = `${lock}.${randomUUID()}`;
    try {
      await rename(lock, moved);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') throw running();
      throw error;
    }
    if ((await textOf(moved)) !== seen) {
      // Someone else replaced it in between: theirs goes back.
      await rename(moved, lock);
      throw running();
    }
    await rm(moved, { force: true });
  }
}
