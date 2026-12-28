import { changesTestSettings, CODE, isTestPath } from '#spine/test-paths.ts';

/** Lines a change adds, by path. */
export type AddedLines = ReadonlyMap<string, readonly string[]>;

/** What a change does to lines, and the files it deletes. */
export interface ChangedLines {
  readonly added: AddedLines;
  readonly removed: AddedLines;
  readonly deleted: readonly string[];
}

interface Hatch {
  readonly name: string;
  readonly files: RegExp;
  readonly line: RegExp;
}

/** Ways to make a check pass without meeting it. A hit makes the change high risk. */
const HATCHES: readonly Hatch[] = [
  {
    name: 'skipped-test',
    files: CODE,
    line: /\b(?:it|test|describe|suite|context)(?:\.\w+){0,5}\.(?:skip|only|todo|fixme|fails|skipIf|runIf)\b|\bx(?:it|test|describe)\s*\(|\bmark\.(?:skip|skipif|xfail)\b|\b(?:pytest|unittest)\.skip|#\[ignore|\bt\.Skip\w*\(/,
  },
  {
    name: 'weak-property-run',
    files: CODE,
    line: /\bnumRuns\s*:\s*\d{1,2}\b(?!\d)|\bmax_examples\s*=\s*\d{1,2}\b(?!\d)/,
  },
  {
    name: 'silenced-check',
    files: CODE,
    line: /eslint-disable|@ts-(?:ignore|nocheck|expect-error)|\btype:\s*ignore|#\s*noqa|\bpragma:\s*no cover|\b(?:istanbul|c8|v8) ignore\b|#\s*nosec\b|\bnolint\b|#!?\[allow\(/,
  },
  {
    name: 'unproved-part',
    files: /\.dfy$/i,
    line: /\bassume\b|\{:(?:verify\s+false|axiom|extern)/,
  },
  { name: 'unproved-part', files: /\.lean$/i, line: /\b(?:sorry|admit|axiom|native_decide)\b/ },
  {
    name: 'unproved-part',
    files: /\.rs$/i,
    line: /\bexternal_body\b|\bassume_specification\b|\b(?:admit|assume)\s*\(/,
  },
];

/** Names of the escape hatches a change opens, sorted; never paths or code. */
export function escapeHatches({ added, removed, deleted }: ChangedLines): readonly string[] {
  const found = new Set<string>();
  for (const [path, lines] of added) {
    for (const hatch of HATCHES.filter((h) => h.files.test(path))) {
      if (lines.some((line) => hatch.line.test(line))) found.add(hatch.name);
    }
  }
  // Git and editors show such a file as binary, so nobody would read it.
  const hidden = [...added].some(
    ([path, lines]) => CODE.test(path) && lines.some((line) => line.includes('\0')),
  );
  if (hidden) found.add('unreadable-code');
  if (deleted.some((path) => CODE.test(path) && isTestPath(path))) found.add('deleted-test');
  // The tests stay as they were and never run: nobody would notice from the test files.
  const settings = [...added, ...removed].some(([path, lines]) => changesTestSettings(path, lines));
  if (settings || deleted.some((path) => changesTestSettings(path, []))) {
    found.add('changed-test-settings');
  }
  return [...found].sort();
}

/**
 * The lines a `git diff -U0` adds, or with `-` the ones it takes out. Hunk sizes come from the `@@` line, so a line
 * that looks like a file header is still counted as code of its own file.
 */
export function addedLines(diff: string, sign: '+' | '-' = '+'): AddedLines {
  const header = `${sign.repeat(3)} `;
  const out = new Map<string, string[]>();
  let lines: string[] = [];
  let left = 0;
  for (const line of diff.split('\n')) {
    if (left > 0) {
      if (line.startsWith('\\')) continue;
      if (line.startsWith(sign)) lines.push(line.slice(1));
      left -= 1;
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk !== null) left = Number(hunk[1] ?? '1') + Number(hunk[2] ?? '1');
    else if (line.startsWith(header)) {
      lines = [];
      out.set(
        line
          .slice(4)
          // Git ends a path that has a space with a tab.
          .replace(/\t$/, '')
          .replace(/^"?[ab]\//, '')
          .replace(/"$/, ''),
        lines,
      );
    }
  }
  return out;
}
