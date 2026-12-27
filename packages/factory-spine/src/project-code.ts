import { git } from '#spine/git.ts';
import type { ProjectCode } from '#spine/import-graph.ts';

const SCRIPTS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte'];
const CODE = [...SCRIPTS, 'py', 'pyi'].map((end) => `:(glob,icase)**/*.${end}`);
const SETTINGS = ['package.json', 'tsconfig*.json', 'jsconfig.json'].map(
  (name) => `:(glob)**/${name}`,
);
/** Longer lines are generated or packed code, not imports a person wrote. */
const MAX_LINE = 2000;
const TIMEOUT_MS = 60_000;
const S = '[[:space:]]';
const IMPORT =
  `(from|import|require)${S}*\\(?${S}*['"]|` +
  // A name that is computed or stands on the next line: nobody can follow it.
  `(^|[^.A-Za-z0-9_$])(import|require)${S}*\\(${S}*([^'")[:space:]]|$)|` +
  `^${S}*(from${S}+[.A-Za-z_][.A-Za-z0-9_]*${S}+import|import${S}+[A-Za-z_])|` +
  // The first line of an import over several lines says whether it is of types only.
  `^${S}*(import|export)${S}+(type${S}+)?\\{`;

/** The lines of the commit that match, by file, in one git call. */
async function lines(
  root: string,
  sha: string,
  pattern: string,
  files: readonly string[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, readonly string[]>> {
  // `--text`: a NUL character must not hide a file as binary.
  const shape = ['--no-color', '--no-line-number', '--no-column', '--full-name', '-z'];
  const flags = ['--text', '--no-textconv', ...shape, '-E'];
  const args = ['grep', ...flags, '-e', pattern, sha, '--', ...files];
  const { stdout } = await git(root, args, { okCodes: [1], timeoutMs: TIMEOUT_MS, signal });
  const found = new Map<string, string[]>();
  for (const row of stdout.split('\n')) {
    const end = row.indexOf('\0');
    if (end === -1 || row.length - end > MAX_LINE) continue;
    const path = row.slice(sha.length + 1, end);
    const text = row.slice(end + 1).replace(/\r$/, '');
    const own = found.get(path);
    if (own === undefined) found.set(path, [text]);
    else own.push(text);
  }
  return found;
}

/**
 * What `ImportGraph` reads of a commit. From the commit and never from a worktree, so a build
 * cannot make the reach of its own change look smaller.
 */
export async function projectCode(
  root: string,
  sha: string,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<ProjectCode> {
  const [imports, settings] = await Promise.all([
    lines(root, sha, IMPORT, CODE, signal),
    lines(root, sha, '', SETTINGS, signal),
  ]);
  const texts = [...settings].map(([path, own]) => [path, own.join('\n')] as const);
  return { paths, imports, settings: new Map(texts) };
}
