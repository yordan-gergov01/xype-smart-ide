import { isAbsolute, relative } from 'node:path';

import { BOX_TOOL } from 'factory-pack';
import { JOBS } from 'xype-config';

import type { Clock } from '#spine/clock.ts';
import { FactoryError } from '#spine/errors.ts';
import type { JobFolder } from '#spine/job-folder.ts';
import { leaksIn } from '#spine/leaks.ts';
import { printable } from '#spine/printable.ts';
import { jsonLines } from '#spine/run-lines.ts';
import type { ClaudeRunner } from '#spine/runner.ts';
import type { ToolUse } from '#spine/tool-use.ts';

/**
 * What the last run of a job did, line by line, for the person who watches it. It stays in the
 * job's folder and nothing is decided from it. It holds the spine's own lines, names of tools,
 * and the files and commands they were used on. An agent chooses the names of files, so they are
 * data; nothing else of its text is in it.
 */
export const ACTIVITY_FILE = 'activity.jsonl';

/** `now` names who or what begins to work; `step` is a line of the run as it was said. */
const KINDS = ['now', 'step', 'tool', 'stop'] as const;
export type ActivityKind = (typeof KINDS)[number];

export interface ActivityLine {
  readonly at: string;
  readonly kind: ActivityKind;
  readonly text: string;
}

const MAX_TEXT = 300;
const WITHHELD = 'withheld: it looks like it holds a sign-in value';
const COMMAND = /^[a-z][a-z0-9-]{0,39}$/;
const VERBS: ReadonlyMap<string, string> = new Map([
  ['Read', 'reads'],
  ['Grep', 'searches'],
  ['Glob', 'lists'],
  ['Edit', 'edits'],
  ['Write', 'writes'],
]);

function shownPath(path: string | undefined, worktree: string): string {
  if (path === undefined || path === '') return 'the project';
  const inside = isAbsolute(path) ? relative(worktree, path) : path;
  if (inside === '') return 'the project';
  const names = inside.split(/[\\/]/);
  // `~` is a home folder, `C:x` a place on another drive.
  if (isAbsolute(inside) || names.includes('..') || /^(?:~|[a-z]:)/i.test(inside))
    return 'a place outside the project';
  return names.join('/');
}

/** The call in a few words; `worktree` is where the agent works. */
export function toolLine({ tool, path, command }: ToolUse, worktree: string): string {
  if (tool === BOX_TOOL) {
    return `runs ${command !== undefined && COMMAND.test(command) ? command : 'a command'}`;
  }
  return `${VERBS.get(tool) ?? 'uses'} ${shownPath(path, worktree)}`;
}

/** Notes what a run does. Without `begin` it notes nothing. */
export class Activity {
  readonly #folder: JobFolder;
  readonly #clock: Clock;
  #id: string | undefined;
  #count = 0;
  #size = 0;
  #queue: Promise<void> = Promise.resolve();

  constructor(folder: JobFolder, clock: Clock) {
    this.#folder = folder;
    this.#clock = clock;
  }

  /** Starts the record of a run anew. Call it only while the job is locked. */
  async begin(id: string): Promise<void> {
    await this.#folder.write(id, ACTIVITY_FILE, '');
    this.#id = id;
    this.#count = 0;
    this.#size = 0;
  }

  /** Notes why the run ended, and waits until everything is written. */
  async end(why: string): Promise<void> {
    this.note('stop', why);
    this.#id = undefined;
    await this.#queue;
  }

  /** Notes what happens in `work`, which holds the job's lock, and why it ended. */
  async during<T>(id: string, work: () => Promise<T>): Promise<T> {
    await this.begin(id);
    let why = 'the run ended';
    try {
      return await work();
    } catch (error) {
      why = error instanceof FactoryError ? error.message : 'the run failed';
      throw error;
    } finally {
      await this.end(why);
    }
  }

  note(kind: ActivityKind, text: string): void {
    const id = this.#id;
    const full = this.#count >= JOBS.activityLines || this.#size >= JOBS.activityBytes;
    if (id === undefined || (full && kind !== 'stop' && kind !== 'now')) return;
    this.#count += 1;
    // An agent chooses the names of its files, so one could carry a value it has seen.
    const words = leaksIn(text).length > 0 ? WITHHELD : text;
    const shown = printable(words).slice(0, MAX_TEXT);
    const line = JSON.stringify({ at: this.#clock.now().toISOString(), kind, text: shown });
    this.#size += Buffer.byteLength(line);
    // A line that cannot be written is one line less to read; the work goes on.
    this.#queue = this.#queue
      .then(() => this.#folder.append(id, ACTIVITY_FILE, line))
      .catch(() => undefined);
  }

  /** The runner, with every tool its agents use noted. */
  watched(runner: ClaudeRunner): ClaudeRunner {
    return {
      run: (stage, signal) =>
        runner.run(stage, signal, (use) => {
          this.note('tool', toolLine(use, stage.cwd));
        }),
    };
  }
}

/** The lines of the record; one that cannot be read is left out. */
export function activityLines(text: string): readonly ActivityLine[] {
  return jsonLines(text).flatMap(({ at, kind, text: words }) => {
    const known = KINDS.find((one) => one === kind);
    return typeof at === 'string' && known !== undefined && typeof words === 'string'
      ? [{ at, kind: known, text: words }]
      : [];
  });
}
