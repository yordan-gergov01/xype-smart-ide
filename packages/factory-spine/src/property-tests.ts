import { DocumentRefusedError } from '#spine/errors.ts';

/** A test file the person approved inside the spec; the builder cannot change it. */
export interface PropertyTest {
  /** Relative to the project, with `/`. */
  readonly path: string;
  readonly text: string;
}

const MAX_FILES = 10;
/** A folder or file name: no leading dot, so no `..`, `.git`, `.factory` or `.github`. */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const OPEN = /^(`{3,}|~{3,})[A-Za-z]{1,20} file=(\S{1,300})[ \t]*$/;
/** Anywhere in a line: a list item or an indented line can hold a fence too. */
const FENCE = /`{3}|~{3}/;
const NONE = /^[^\p{L}]{0,5}none[^\p{L}]{1,5}\p{L}/iu;

function fail(problem: string): never {
  throw new DocumentRefusedError(`the agent's spec.md ${problem}`);
}

function checkedPath(path: string): string {
  const parts = path.split('/');
  const name = parts.at(-1) ?? '';
  if (!parts.every((part) => SEGMENT.test(part) && !part.endsWith('.'))) {
    fail('has a property test outside the project or in a hidden folder');
  }
  if (!/property/i.test(name)) fail('has a property test whose file name lacks "property"');
  return path;
}

/** The fenced blocks; every one must say `<language> file=<path>`, so none is dropped unseen. */
function blocks(section: string): PropertyTest[] {
  const files: PropertyTest[] = [];
  let open: { readonly fence: string; readonly path: string; readonly lines: string[] } | undefined;
  for (const line of section.split(/\r?\n/)) {
    if (open === undefined) {
      const [, fence = '', path = ''] = OPEN.exec(line) ?? [];
      if (fence !== '') open = { fence, path: checkedPath(path), lines: [] };
      else if (FENCE.test(line)) fail('has a block under "Property tests" without file=<path>');
    } else if (line.trimEnd() === open.fence) {
      files.push({ path: open.path, text: `${open.lines.join('\n')}\n` });
      open = undefined;
    } else open.lines.push(line);
  }
  if (open !== undefined) fail('has a property test without its closing fence');
  return files;
}

/** The files under "Property tests"; without any, the section must say `None: <reason>`. */
export function propertyTests(section: string): readonly PropertyTest[] {
  const files = blocks(section);
  if (files.length === 0 && !NONE.test(section)) {
    fail('has no property test file and gives no reason ("None: ...")');
  }
  if (files.length > MAX_FILES) fail(`has more than ${String(MAX_FILES)} property test files`);
  if (new Set(files.map((f) => f.path.toLowerCase())).size !== files.length) {
    fail('names the same property test file twice');
  }
  return files;
}

/**
 * True when writing `path` would replace a file of the project, or needs a folder where it
 * has a file or a folder of another case: Windows does not tell `A.ts` from `a.ts`.
 */
export function clashes(path: string, project: readonly string[]): boolean {
  const names = new Map<string, Set<string>>();
  const files = new Set(project);
  for (const file of project) {
    const parts = file.split('/');
    parts.forEach((_, i) => {
      const name = parts.slice(0, i + 1).join('/');
      const lower = name.toLowerCase();
      names.set(lower, (names.get(lower) ?? new Set()).add(name));
    });
  }
  const parts = path.split('/');
  return parts.some((_, i) => {
    const name = parts.slice(0, i + 1).join('/');
    const known = names.get(name.toLowerCase());
    if (known === undefined) return false;
    return i === parts.length - 1 || files.has(name) || !known.has(name);
  });
}
