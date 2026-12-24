import type { ProjectFiles } from '#spine/project-files.ts';
import { MAKE, TOOLCHAINS, type Commands, type Folder, type Toolchain } from '#spine/toolchains.ts';

/** The checks of one folder of the project. */
export interface FolderChecks extends Commands {
  readonly toolchain: string;
  /** Relative to the project, with `/`; '' is the project itself. */
  readonly dir: string;
}

const MAX_DEPTH = 3;
const MAX_FOLDERS = 20;
/** Folders read per toolchain, so a huge tree costs little. */
const MAX_READ = 50;
/** Written into a shell script, so only plain names; the script quotes them for spaces. */
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_. -]*$/;
/** Folders whose manifests are samples, other people's code or an app's generated shells. */
const NOT_THE_PROJECT =
  /^(?:node_modules|vendor|third[_-]?party|examples?|samples?|demos?|fixtures?|testdata|templates?|docs?|android|ios)$/i;
const TEST_FOLDER = /^(?:tests?|__tests__)$/i;

const dirOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0));
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const isIn = (path: string, dir: string): boolean => dir === '' || path.startsWith(`${dir}/`);

function ownFolder(dir: string, inTestFolders: boolean): boolean {
  const parts = dir === '' ? [] : dir.split('/');
  return (
    parts.length <= MAX_DEPTH &&
    parts.every(
      (part) =>
        PLAIN.test(part) &&
        !NOT_THE_PROJECT.test(part) &&
        (inTestFolders || !TEST_FOLDER.test(part)),
    )
  );
}

/** One of `nested` lies between the file and `dir`; asks once per folder on the way up. */
function isBelow(path: string, dir: string, nested: ReadonlySet<string>): boolean {
  for (let at = dirOf(path); at !== dir && at !== ''; at = dirOf(at)) {
    if (nested.has(at)) return true;
  }
  return false;
}

async function folderOf(
  files: ProjectFiles,
  dir: string,
  { reads, nested }: { readonly reads: readonly string[]; readonly nested: ReadonlySet<string> },
): Promise<Folder> {
  const lead = dir === '' ? 0 : dir.length + 1;
  const inside = files.paths.filter((path) => isIn(path, dir));
  const below = inside
    .filter((path) => !isBelow(path, dir, nested))
    .map((path) => path.slice(lead));
  const names = new Set(below.filter((path) => !path.includes('/')));
  const texts = new Map<string, string>();
  for (const name of reads.filter((read) => names.has(read))) {
    texts.set(name, await files.text(dir === '' ? name : `${dir}/${name}`));
  }
  return { names, below, text: (name) => texts.get(name) ?? '' };
}

export interface Detected {
  readonly found: readonly FolderChecks[];
  /** Folders with a manifest that nothing checks, for the person: `api (Python)`. */
  readonly leftOut: readonly string[];
}

const placeOf = (toolchain: string, dir: string): string =>
  `${dir === '' ? 'the project itself' : dir} (${toolchain})`;

/** The checks of every folder with this toolchain's manifest that no folder above covers. */
async function checksOf(toolchain: Toolchain, files: ProjectFiles): Promise<Detected> {
  const dirs = new Set(
    files.paths.filter((path) => toolchain.manifest.test(nameOf(path))).map(dirOf),
  );
  const own = [...dirs]
    .filter((dir) => ownFolder(dir, toolchain.inTestFolders === true))
    .sort((a, b) => a.length - b.length);
  const all = new Set(own);
  const leftOut = own.slice(MAX_READ);
  const covered: string[] = [];
  const found: FolderChecks[] = [];
  for (const dir of own.slice(0, MAX_READ)) {
    if (covered.some((above) => isIn(dir, above))) continue;
    const part = { reads: toolchain.reads, nested: all };
    const alone = await folderOf(files, dir, part);
    const covers = toolchain.covers(alone);
    if (covers) covered.push(dir);
    const folder = covers
      ? await folderOf(files, dir, { ...part, nested: new Set<string>() })
      : alone;
    const commands = toolchain.commands(folder);
    if (commands.checks.length === 0) leftOut.push(dir);
    else found.push({ toolchain: toolchain.name, dir, ...commands });
  }
  return { found, leftOut: leftOut.map((dir) => placeOf(toolchain.name, dir)) };
}

/**
 * How the project is checked, read from its manifests without running anything. An empty
 * answer means a person has to say.
 */
export async function detectChecks(files: ProjectFiles): Promise<Detected> {
  const all: Detected[] = [];
  for (const toolchain of TOOLCHAINS) all.push(await checksOf(toolchain, files));
  const found = all.flatMap((one) => one.found);
  const leftOut = all.flatMap((one) => one.leftOut);
  if (found.length === 0)
    return { found: (await checksOf(MAKE, files)).found.slice(0, 1), leftOut };
  const over = found.slice(MAX_FOLDERS).map(({ toolchain, dir }) => placeOf(toolchain, dir));
  return { found: found.slice(0, MAX_FOLDERS), leftOut: [...leftOut, ...over] };
}
