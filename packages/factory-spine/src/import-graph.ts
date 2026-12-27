import { isBuiltin } from 'node:module';
import { posix } from 'node:path';

import { TEST_FILE } from '#spine/escape-hatches.ts';
import { isRecord, type Fields } from '#spine/fields.ts';

/** The code of one commit, as far as its imports tell what uses what. */
export interface ProjectCode {
  /** Every file, with `/`. */
  readonly paths: readonly string[];
  /** The lines that look like imports, by file. */
  readonly imports: ReadonlyMap<string, readonly string[]>;
  /** The text of every `package.json`, `tsconfig*.json` and `jsconfig.json`. */
  readonly settings: ReadonlyMap<string, string>;
}

export const SCRIPT = /\.[cm]?[jt]sx?$/i;
export const PYTHON = /\.pyi?$/i;

/** Where an import leads: files of the project, somewhere outside it, or nobody knows. */
type Lead = readonly string[] | 'outside' | 'unknown';

/** A name pattern such as `#spine/*` or `@/*`, for the files below `scope`. */
interface Alias {
  readonly scope: string;
  readonly before: string;
  readonly after: string;
  readonly targets: readonly string[];
}

/** Tests and what only they use. */
export const isTest = (path: string): boolean =>
  TEST_FILE.test(path) || /(?:^|\/)(?:testing|__mocks__|fixtures)\//i.test(path);

const inside = (file: string, folder: string): boolean =>
  folder === '.' || file.startsWith(`${folder}/`);

/** Real conditions nest a few levels; deeper ones would only fill the stack. */
const MAX_DEPTH = 20;

/** Every text in a settings value: conditions nest the same path in several ways. */
function textsIn(value: unknown, depth = 0): readonly string[] {
  if (depth > MAX_DEPTH) return [];
  const inner = (part: unknown): readonly string[] => textsIn(part, depth + 1);
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(inner);
  return isRecord(value) ? Object.values(value).flatMap(inner) : [];
}

/** A real settings file is far smaller; a huge one is not read. */
const MAX_SETTINGS = 256 * 1024;

/**
 * JSON as TypeScript's settings have it: with comments and commas at the end. A string or a
 * comment that never closes is taken to the end at once, so no file can stall the spine.
 */
function looseJson(text: string): Fields {
  if (text.length > MAX_SETTINGS) return {};
  const keep = (_: string, string?: string): string => string ?? '';
  const plain = text
    .replace(/("(?:[^"\\\n]|\\.)*"?)|\/\/[^\n]*|\/\*(?:[^]*?\*\/|[^]*$)/g, keep)
    .replace(/("(?:[^"\\\n]|\\.)*"?)|,(?=\s*[}\]])/g, keep);
  try {
    const value: unknown = JSON.parse(plain);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

const fieldsOf = (value: unknown): Fields => (isRecord(value) ? value : {});

function aliasesOf(scope: string, base: string, names: unknown): readonly Alias[] {
  return Object.entries(fieldsOf(names)).map(([pattern, value]) => {
    const [before = '', after] = pattern.split('*', 2);
    const targets = textsIn(value).map((target) => posix.join(base, target));
    // Without a star the pattern is a whole name.
    return { scope, before, after: after ?? '\0', targets };
  });
}

const STATIC = /^\s*(?:(?:import|export|\})[^'"]*\bfrom|import)\s*(['"])([^'"]+)\1/;
const LOADED = /(?<![.\w$])(?:import|require)\s*\(\s*(['"])([^'"]+)\1/g;
/** A name that is put together while the code runs, or stands on the next line. */
const COMPUTED = /(?<![.\w$])(?:import|require)\s*\(\s*(?:[^'"\s)]|$)/;

/** The import names of JavaScript and TypeScript, followed to files of the project. */
class ScriptNames {
  readonly #files: ReadonlySet<string>;
  readonly #aliases: Alias[] = [];
  /** Folders that names without a dot start from (`baseUrl`). */
  readonly #bases: { readonly scope: string; readonly base: string }[] = [];
  readonly #packages = new Map<string, readonly string[]>();
  readonly #exports = new Map<string, Fields>();
  readonly #installed = new Set(['vscode']);

  constructor({ paths, settings }: ProjectCode) {
    this.#files = new Set(paths);
    for (const [path, text] of settings) {
      const folder = posix.dirname(path);
      if (posix.basename(path) === 'package.json') this.#package(folder, looseJson(text));
      else this.#settings(folder, looseJson(text));
    }
    // The nearest settings win.
    this.#aliases.sort(
      (a, b) => b.scope.length - a.scope.length || b.before.length - a.before.length,
    );
  }

  #package(folder: string, value: Fields): void {
    for (const key of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const name of Object.keys(fieldsOf(value[key]))) this.#installed.add(name);
    }
    this.#aliases.push(...aliasesOf(folder, folder, value.imports));
    if (typeof value.name !== 'string') return;
    const named = [...textsIn(value.exports), ...textsIn(value.module), ...textsIn(value.main)];
    const entries = [...named, 'index', 'src/index'].map((entry) => posix.join(folder, entry));
    this.#packages.set(value.name, entries);
    this.#exports.set(value.name, fieldsOf(value.exports));
  }

  #settings(folder: string, value: Fields): void {
    const { baseUrl, paths } = fieldsOf(value.compilerOptions);
    const base = typeof baseUrl === 'string' ? posix.join(folder, baseUrl) : folder;
    if (typeof baseUrl === 'string') this.#bases.push({ scope: folder, base });
    this.#aliases.push(...aliasesOf(folder, base, paths));
  }

  /** The file a path without its ending, or with the one it gets when built, stands for. */
  #file(path: string): readonly string[] {
    const source = path.replace(/\.([cm]?)js(x?)$/i, '.$1ts$2');
    const ends = [
      '',
      '.ts',
      '.tsx',
      '.js',
      '.jsx',
      '.mts',
      '.cts',
      '.mjs',
      '.cjs',
      '.d.ts',
      '.vue',
      '.svelte',
    ];
    const names = [
      ...[path, source, source.replace(/\.ts$/, '.tsx')],
      ...ends.map((end) => `${path}${end}`),
      ...ends.slice(1).map((end) => `${path}/index${end}`),
    ];
    const found = names.find((name) => this.#files.has(name));
    return found === undefined ? [] : [found];
  }

  /** The first of the places that is a file of the project. */
  #first(places: readonly string[]): readonly string[] {
    for (const place of places) {
      const found = this.#file(place);
      if (found.length > 0) return found;
    }
    return [];
  }

  #byAlias(name: string, from: string): Lead | undefined {
    const alias = this.#aliases.find(
      ({ scope, before, after }) =>
        inside(from, scope) &&
        (after === '\0' ? name === before : name.startsWith(before) && name.endsWith(after)),
    );
    if (alias === undefined || (alias.before === '' && alias.after === '')) return undefined;
    const { before, after, targets } = alias;
    const rest = after === '\0' ? '' : name.slice(before.length, name.length - after.length);
    const found = this.#first(targets.map((target) => target.replace('*', () => rest)));
    return found.length > 0 ? found : 'unknown';
  }

  /** What a package says stands behind `name/rest`. */
  #subpaths(name: string, folder: string, rest: string): readonly string[] {
    return textsIn(this.#exports.get(name)?.[`./${rest}`]).map((path) => posix.join(folder, path));
  }

  #byPackage(name: string): Lead | undefined {
    const parts = name.split('/');
    const own = parts.slice(0, name.startsWith('@') ? 2 : 1).join('/');
    const entries = this.#packages.get(own);
    if (entries !== undefined) {
      const folder = posix.dirname(entries.at(-2) ?? '');
      const rest = name.slice(own.length + 1);
      const places =
        rest === ''
          ? entries
          : [
              ...this.#subpaths(own, folder, rest),
              posix.join(folder, rest),
              posix.join(folder, 'src', rest),
            ];
      const found = this.#first(places);
      return found.length > 0 ? found : 'unknown';
    }
    return this.#installed.has(own) || this.#installed.has(`@types/${own}`) ? 'outside' : undefined;
  }

  lead(name: string, from: string): Lead {
    if (/^\.{1,2}(?:\/|$)/.test(name)) {
      const found = this.#file(posix.join(posix.dirname(from), name));
      return found.length > 0 ? found : 'unknown';
    }
    if (isBuiltin(name) || /^[a-z]+:/.test(name)) return 'outside';
    const known = this.#byAlias(name, from) ?? this.#byPackage(name);
    if (known !== undefined) return known;
    const bases = this.#bases.filter(({ scope }) => inside(from, scope));
    const found = this.#first(bases.map(({ base }) => posix.join(base, name)));
    return found.length > 0 ? found : 'unknown';
  }

  /** Without imports of types only: the compiler finds what breaks there, and it ships nothing. */
  leads(lines: readonly string[], from: string): readonly Lead[] {
    /** Inside an import of types that goes on over several lines. */
    let types = false;
    return lines
      .flatMap((line) => line.split(';'))
      .flatMap((line) => {
        if (/^\s*(?:import|export)\s+type\b/.test(line)) {
          types = /^\s*\w+\s+type\s*\{[^}]*$/.test(line);
          return [];
        }
        if (types && /^\s*\}/.test(line)) {
          types = false;
          return [];
        }
        return this.#line(line, from);
      });
  }

  #line(line: string, from: string): readonly Lead[] {
    const code = line.replace(/\/\*[^]*?\*\//g, ' ');
    const [, , whole] = STATIC.exec(code) ?? [];
    const loaded = [...code.matchAll(LOADED)].map(([, , name = '']) => name);
    const names = whole === undefined ? loaded : [whole, ...loaded];
    // A question mark asks a bundler for another form of the same file.
    const leads = names.map((name) => this.lead(name.replace(/\?.*$/, ''), from));
    return COMPUTED.test(code) ? [...leads, 'unknown'] : leads;
  }
}

/** First names of Python's own library: a file of that name elsewhere in the project is not meant. */
const STANDARD: ReadonlySet<string> = new Set(
  (
    'abc argparse array ast asyncio base64 binascii bisect builtins calendar cgi cmd code codecs ' +
    'collections colorsys compileall concurrent configparser contextlib copy csv ctypes curses ' +
    'dataclasses datetime dbm decimal difflib dis doctest email encodings enum errno filecmp ' +
    'fileinput fnmatch fractions ftplib functools gc getpass gettext glob graphlib gzip hashlib ' +
    'heapq hmac html http imaplib importlib inspect io ipaddress itertools json keyword linecache ' +
    'locale logging lzma mailbox marshal math mimetypes mmap multiprocessing netrc numbers ' +
    'operator os pathlib pdb pickle pkgutil platform plistlib poplib posixpath pprint profile ' +
    'pstats pydoc queue quopri random re readline reprlib resource runpy sched secrets select ' +
    'selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 ssl stat ' +
    'statistics string stringprep struct subprocess symtable sys sysconfig syslog tarfile ' +
    'tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace ' +
    'traceback tracemalloc tty turtle types typing unicodedata unittest urllib uuid venv warnings ' +
    'wave weakref webbrowser winreg wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo'
  ).split(' '),
);

/** The import names of Python, followed to files of the project. */
class PythonNames {
  readonly #files: ReadonlySet<string>;
  /** The folders below which a first name (`backend`) is found. */
  readonly #roots = new Map<string, Set<string>>();
  readonly #modules = new Map<string, string[]>();

  constructor({ paths }: ProjectCode) {
    const own = paths.filter((path) => PYTHON.test(path));
    this.#files = new Set(own);
    for (const path of own) {
      const folder = posix.dirname(path);
      const beside = this.#modules.get(folder);
      if (beside === undefined) this.#modules.set(folder, [path]);
      else beside.push(path);
      let name = path.replace(PYTHON, '');
      for (let at = folder; ; at = posix.dirname(at)) {
        const first = posix.basename(name);
        const roots = this.#roots.get(first) ?? new Set<string>();
        this.#roots.set(first, roots.add(at));
        if (at === '.') break;
        name = at;
      }
    }
  }

  #module(place: string): readonly string[] {
    const names = [`${place}.py`, `${place}.pyi`, `${place}/__init__.py`, `${place}/__init__.pyi`];
    return names.filter((name) => this.#files.has(name)).slice(0, 1);
  }

  /**
   * Where a dotted name may start: next to or above the file, else anywhere. `own` when the
   * name can only be the project's, so that not finding it is worth saying.
   */
  #places(
    name: string,
    from: string,
  ): { readonly places: readonly string[]; readonly own: boolean } {
    const dots = /^\.*/.exec(name)?.[0].length ?? 0;
    const parts = name
      .slice(dots)
      .split('.')
      .filter((part) => part !== '');
    if (dots > 0) {
      const up = Array.from({ length: dots - 1 }, () => '..');
      return { places: [posix.join(posix.dirname(from), ...up, ...parts)], own: true };
    }
    const first = parts[0] ?? '';
    const roots = [...(this.#roots.get(first) ?? [])];
    // Inside a package `import logging` means Python's own, whatever file stands beside it.
    const starts = (root: string): boolean =>
      !STANDARD.has(first) || !this.#files.has(posix.join(root, '__init__.py'));
    const near = roots.filter((root) => inside(from, root) && starts(root));
    const used = near.length > 0 || STANDARD.has(first) ? near : roots;
    return { places: used.map((root) => posix.join(root, ...parts)), own: near.length > 0 };
  }

  /** `from place import names`: the module itself, and modules among the names. */
  #from(place: string, names: string): readonly string[] {
    const own = this.#module(place);
    if (own.some((file) => !/__init__\.pyi?$/.test(file))) return own;
    // The names go on in lines that were not read: any module of the package may be meant.
    if (/\*|\\\s*$|\([^)]*$/.test(names)) return [...own, ...(this.#modules.get(place) ?? [])];
    const each = names.replace(/#.*$|[()]/g, '').split(',');
    return [
      ...own,
      ...each.flatMap((name) => this.#module(posix.join(place, name.trim().split(/\s/)[0] ?? ''))),
    ];
  }

  leads(lines: readonly string[], from: string): readonly Lead[] {
    return lines.flatMap((line) => this.#line(line, from));
  }

  #lead(name: string, from: string, filesAt: (place: string) => readonly string[]): Lead {
    const { places, own } = this.#places(name, from);
    const files = places.flatMap(filesAt);
    if (files.length > 0) return files;
    return own ? 'unknown' : 'outside';
  }

  #line(line: string, from: string): readonly Lead[] {
    const [, name, names = ''] = /^\s*from\s+([.\w]+)\s+import\b(.*)$/.exec(line) ?? [];
    if (name !== undefined) return [this.#lead(name, from, (place) => this.#from(place, names))];
    const [, plain = ''] = /^\s*import\s+([\w.,\s]+)/.exec(line) ?? [];
    return plain
      .split(',')
      .map((part) => part.trim().split(/\s/)[0] ?? '')
      .filter((part) => part !== '')
      .map((part) => this.#lead(part, from, (place) => this.#module(place)));
  }
}

/** Who uses which file, read from the imports. */
export class ImportGraph {
  readonly #users = new Map<string, Set<string>>();
  /** Some import of shipped code leads to a name that could not be followed. */
  readonly partial: boolean;

  constructor(code: ProjectCode) {
    const scripts = new ScriptNames(code);
    const python = new PythonNames(code);
    let partial = false;
    for (const [from, lines] of code.imports) {
      // Tests that use a file are its safety net, not its reach.
      if (isTest(from)) continue;
      const names = PYTHON.test(from) ? python : scripts;
      for (const lead of names.leads(lines, from)) {
        if (lead === 'unknown') partial = true;
        else if (lead !== 'outside') for (const file of lead) this.#use(file, from);
      }
    }
    this.partial = partial;
  }

  #use(file: string, by: string): void {
    const users = this.#users.get(file);
    if (users === undefined) this.#users.set(file, new Set([by]));
    else users.add(by);
  }

  /** The files that use `path` themselves; tests are left out. */
  users(path: string): ReadonlySet<string> {
    return this.#users.get(path) ?? new Set();
  }

  /** Every file that uses `path`, directly or through others; tests are left out. */
  dependents(path: string): ReadonlySet<string> {
    const found = new Set<string>();
    const open = [path];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      for (const user of this.#users.get(at) ?? []) {
        if (user === path || found.has(user)) continue;
        found.add(user);
        open.push(user);
      }
    }
    return found;
  }
}
