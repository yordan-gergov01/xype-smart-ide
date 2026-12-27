import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';

import { renameOver } from '#spine/fs-paths.ts';
import { changedNames, type IntegritySnapshot } from '#spine/integrity.ts';

/** Moved by a person's ordinary work between two runs, so not compared after a crash. */
const PERSONS_OWN = ['ref/', 'git/HEAD', 'user/'];

type Entries = readonly (readonly [string, string])[];

/**
 * The integrity check of a running step, kept outside the project. When the spine is ended
 * in the middle of a step (a Ctrl+C during a long clean-up, a closed terminal, a stage that
 * ends its parent), the next command that uses the jobs compares with it (cut-off-steps.ts),
 * so a change made in that step is held and not adopted.
 * Digests and names only.
 */
export class StepRecord {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  /** The snapshot before the step, and what the spine wrote in it so far. */
  async save(before: IntegritySnapshot, written: ReadonlyMap<string, string>): Promise<void> {
    const temp = `${this.#file}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify({ before: [...before], written: [...written] }));
    await renameOver(temp, this.#file);
  }

  async clear(): Promise<void> {
    await rm(this.#file, { force: true });
  }

  /** What changed since the step that was cut off began, beyond the spine's own writes. */
  async changedSince(now: IntegritySnapshot, jobId: string): Promise<string[]> {
    let saved: { readonly before: Entries; readonly written: Entries };
    try {
      saved = JSON.parse(await readFile(this.#file, 'utf8')) as typeof saved;
      const before = new Map(saved.before);
      return changedNames(before, now, jobId, new Map(saved.written)).filter(
        // The spine may have been ended between noting a write and making it.
        (name) =>
          before.get(name) !== now.get(name) && !PERSONS_OWN.some((own) => name.startsWith(own)),
      );
    } catch {
      return ['the record of the step'];
    }
  }
}
