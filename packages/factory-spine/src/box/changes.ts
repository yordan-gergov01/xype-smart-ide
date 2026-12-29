import { mkdir, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { FactoryError } from '#spine/errors.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { linkedFolders } from '#spine/work-commit.ts';

/** What a command did to one file, as the box's own git says it: never trusted. */
export interface Change {
  /** Relative to the project, with `/`. */
  readonly path: string;
  /** Undefined when the command removed the file. */
  readonly blob: string | undefined;
  readonly mode: string;
}

/** A command's files are not taken into the worktree; the message is for the agent. */
export class ChangeRefusedError extends FactoryError {
  override name = 'ChangeRefusedError';
}

export const MAX_FILES = 2000;
export const MAX_BYTES = 20 * 1024 * 1024;

const GONE = '000000';
const PLAIN = new Set(['100644', '100755']);
const RAW = /^:\d{6} (\d{6}) [0-9a-f]{40} ([0-9a-f]{40}) [A-Z]\d*$/;

function refuse(why: string): never {
  throw new ChangeRefusedError(why);
}

const shown = (path: string): string => JSON.stringify(path.slice(0, 200));

/** Reads `git diff-tree --raw -z`; anything of another shape refuses all of it. */
export function changesIn(raw: Buffer): Change[] {
  // Names that are no UTF-8 would come out as other names.
  const text = new TextDecoder('utf-8', { fatal: true });
  let fields: string[];
  try {
    fields = text.decode(raw).split('\0');
  } catch {
    refuse('a file name is not readable text');
  }
  fields.pop();
  const changes: Change[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const [, mode = '', blob = ''] =
      RAW.exec(fields[i] ?? '') ?? refuse('the list of files is not readable');
    const path = fields[i + 1] ?? refuse('the list of files is not readable');
    changes.push({ path, mode, blob: mode === GONE ? undefined : blob });
  }
  return changes;
}

/** What Windows would read as another file, a stream of one, or a device. */
const ODD_NAME =
  /[\p{C}<>:"|?*\\]|~\d|[. ]$|^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/iu;

function checkName(path: string): void {
  const parts = path.split('/');
  const odd = parts.some(
    (part) => part === '' || part === '.' || part === '..' || ODD_NAME.test(part),
  );
  if (odd || path.length > 500) refuse(`${shown(path)} is not a name every system can hold`);
}

/**
 * Refuses the changes unless each is a plain file the agent itself could write. `refusal` is
 * the stage guard's answer for a path; `known` are the project's files before the command.
 */
export function checkChanges(
  changes: readonly Change[],
  refusal: (path: string) => string | undefined,
  known: readonly string[],
): void {
  if (changes.length > MAX_FILES) {
    refuse(`it changed ${String(changes.length)} files, more than ${String(MAX_FILES)}`);
  }
  const removed = new Set(changes.filter(({ blob }) => blob === undefined).map(({ path }) => path));
  const names = new Map<string, string>();
  for (const path of known) if (!removed.has(path)) names.set(path.toLowerCase(), path);
  for (const { path, blob, mode } of changes) {
    checkName(path);
    const why = refusal(path);
    if (why !== undefined) refuse(`${shown(path)}: ${why}`);
    if (blob === undefined) continue;
    if (!PLAIN.has(mode)) refuse(`${shown(path)} is a link or another repository, not a file`);
    const other = names.get(path.toLowerCase());
    if (other !== undefined && other !== path) {
      refuse(`${shown(path)} and ${shown(other)} differ only in upper and lower case`);
    }
    names.set(path.toLowerCase(), path);
  }
}

/** Reads `git cat-file --batch` for these ids, in their order. */
export function blobsIn(batch: Buffer, ids: readonly string[]): Map<string, Buffer> {
  const blobs = new Map<string, Buffer>();
  let at = 0;
  for (const id of ids) {
    const end = batch.indexOf(10, at);
    const head = /^([0-9a-f]{40}) blob (\d{1,9})$/.exec(
      batch.toString('latin1', at, Math.max(end, at)),
    );
    const size = Number(head?.[2]);
    if (head?.[1] !== id || end + 1 + size + 1 > batch.length) refuse('its files are not readable');
    blobs.set(id, batch.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }
  return blobs;
}

/** Removes the folders above a removed file while they are empty, as git does. */
async function dropEmpty(dir: string, path: string): Promise<void> {
  for (let up = dirname(path); up !== '.'; up = dirname(up)) {
    const folder = join(dir, up);
    if ((await readdir(folder)).length > 0) return;
    await rmdir(folder);
  }
}

/** Before anything is written: no file or folder that stays is in the way. */
async function checkPlace(dir: string, path: string, removed: ReadonlySet<string>): Promise<void> {
  const inTheWay = (): never => refuse(`something is in the place of ${shown(path)}`);
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const up = parts.slice(0, i).join('/');
    const info = await lstatIfAny(join(dir, up));
    if (info !== undefined && !info.isDirectory() && !removed.has(up)) inTheWay();
  }
  if ((await lstatIfAny(join(dir, path)))?.isDirectory() !== true) return;
  const inside = await readdir(join(dir, path), { recursive: true, withFileTypes: true });
  const files = inside.filter((entry) => !entry.isDirectory());
  const at = (entry: Dirent): string =>
    relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/');
  if (!files.every((entry) => removed.has(at(entry)))) inTheWay();
}

async function removeFile(dir: string, path: string): Promise<void> {
  const file = join(dir, path);
  if ((await lstatIfAny(file)) === undefined) return;
  await rm(file, { force: true });
  await dropEmpty(dir, path);
}

async function writeNew(dir: string, path: string, content: Buffer): Promise<void> {
  const file = join(dir, path);
  await mkdir(dirname(file), { recursive: true });
  const info = await lstatIfAny(file);
  // A link in its place goes; the file is written new.
  if (info?.isSymbolicLink() === true) await rm(file);
  await writeFile(file, content);
}

/** Writes checked changes into the worktree, never through a link. */
export async function applyChanges(
  dir: string,
  changes: readonly Change[],
  blobs: ReadonlyMap<string, Buffer>,
): Promise<void> {
  const paths = changes.map(({ path }) => path);
  if ((await linkedFolders(dir, paths)).length > 0) refuse('a folder of the project is a link');
  const removed = new Set(changes.filter(({ blob }) => blob === undefined).map(({ path }) => path));
  for (const { path, blob } of changes)
    if (blob !== undefined) await checkPlace(dir, path, removed);
  // Removed first: a file can stand where a folder was, and the other way round.
  for (const { path, blob } of changes) if (blob === undefined) await removeFile(dir, path);
  for (const { path, blob } of changes) {
    if (blob === undefined) continue;
    await writeNew(dir, path, blobs.get(blob) ?? refuse('its files are not readable'));
  }
}
