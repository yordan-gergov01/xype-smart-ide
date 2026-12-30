import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { EXPLORER } from 'xype-config';

import type { FactoryWiring } from '#spine/cli-run.ts';
import { FactoryError } from '#spine/errors.ts';
import { REMOVE_ALL } from '#spine/fs-paths.ts';
import { lockState, removeAbandoned, withLock } from '#spine/held-lock.ts';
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

const textOf = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');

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
    if (given !== '' && given !== this.#digest) await rm(path, REMOVE_ALL);
    return given === this.#digest;
  }

  async give(consent: Consent): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    await writeFile(join(this.folder, consent), `${this.#digest}\n`);
  }

  async take(consent: Consent): Promise<void> {
    await rm(join(this.folder, consent), REMOVE_ALL);
  }

  /** Whether this process still holds the lock; one that waited for hours may have lost it. */
  async holdsLock(): Promise<boolean> {
    return this.#own !== '' && (await textOf(join(this.folder, 'lock'))) === this.#own;
  }

  /** Holds the project's lock while `work` runs; one that a cut-off night left is replaced. */
  async locked<T>(work: () => Promise<T>): Promise<T> {
    await mkdir(this.folder, { recursive: true });
    const lock = join(this.folder, 'lock');
    await this.#clearStale(lock);
    return withLock(
      lock,
      () => Promise.resolve(running()),
      (own) => {
        this.#own = own;
        return work();
      },
    );
  }

  /**
   * Also ends a hold longer than the longest night: another program may have the id by now, and
   * nobody is there at night to look. A night that lost its lock so creates no issue.
   */
  async #clearStale(lock: string): Promise<void> {
    const state = await lockState(lock);
    if (state.kind === 'free') return;
    let stale = state.kind === 'abandoned' ? state.text : undefined;
    if (state.kind === 'held' && state.holder?.since !== undefined && !state.holder.elsewhere) {
      if (Date.now() - state.holder.since >= EXPLORER.maxLockMs) stale = state.text;
    }
    if (stale === undefined || !(await removeAbandoned(lock, stale))) throw running();
  }
}
