import type { RiskRule } from 'factory-pack';

import type { AddedLines } from '#spine/escape-hatches.ts';
import { ImportGraph, isTest, PYTHON, SCRIPT, type ProjectCode } from '#spine/import-graph.ts';
import type { RiskBand } from '#spine/job.ts';
import { printable } from '#spine/printable.ts';
import { bandRank, ruleBand } from '#spine/risk.ts';

/**
 * From this many files that use a changed one themselves, a mistake in it is seen in many
 * places: medium at least. Measured on this repository, 14 of its 272 code files have as many.
 * Files that use it through others are shown but do not count: most code uses most code so.
 */
export const WIDE_USE = 10;

/** One changed file, for a person to choose what to read first. */
export interface FileReach {
  readonly path: string;
  /** What the rules say about this file alone. */
  readonly band: RiskBand;
  readonly rules: readonly string[];
  /** Files that use it themselves, and all that use it through others too; tests left out. */
  readonly users: number;
  readonly dependents: number;
  /** A line that offers something to other files was changed or taken out. */
  readonly offerChanged: boolean;
}

export interface Reach {
  readonly files: readonly FileReach[];
  /** Changed files whose use imports cannot show, such as settings, SQL or another language. */
  readonly unknown: readonly string[];
  /** False when the imports of the project could not be read at all. */
  readonly counted: boolean;
  /** Some import in the project leads to a name that could not be followed. */
  readonly partial: boolean;
}

export interface Change {
  readonly paths: readonly string[];
  /** The lines the change takes out, by file. */
  readonly removed: AddedLines;
  readonly rules: readonly RiskRule[];
}

const PROSE = /\.(?:mdx?|txt|rst|adoc|png|jpe?g|gif|svg|ico|webp|woff2?|pdf)$|(?:^|\/)LICEN[CS]E$/i;
const OFFERED = {
  script: /^\s*(?:export\b|module\.exports|exports\.)/,
  python: /^(?:async def|def|class) [A-Za-z]|^[A-Z][A-Z0-9_]*\s*[:=]/,
} as const;

const measured = (path: string): boolean => SCRIPT.test(path) || PYTHON.test(path);

/** Prose, tests and new code have no users that a mistake could reach. */
function hasNoUsers(path: string, before: ReadonlySet<string>): boolean {
  return PROSE.test(path) || isTest(path) || (measured(path) && !before.has(path));
}

function offers(path: string, lines: readonly string[]): boolean {
  const offered = PYTHON.test(path) ? OFFERED.python : OFFERED.script;
  return measured(path) && !isTest(path) && lines.some((line) => offered.test(line));
}

/**
 * How far the change reaches, from the code before it; `code` is undefined when it could not
 * be read, and then nothing is known.
 */
export function reachOf(change: Change, code: ProjectCode | undefined): Reach {
  const graph = code === undefined ? undefined : new ImportGraph(code);
  const before = new Set(code?.paths ?? change.paths);
  const files = change.paths.map((path): FileReach => {
    const { band, reasons } = ruleBand([path], change.rules);
    return {
      path,
      band,
      rules: reasons,
      users: graph?.users(path).size ?? 0,
      dependents: graph?.dependents(path).size ?? 0,
      offerChanged: offers(path, change.removed.get(path) ?? []),
    };
  });
  const unknown = change.paths.filter(
    (path) => !hasNoUsers(path, before) && (graph === undefined || !measured(path)),
  );
  return { files, unknown, counted: graph !== undefined, partial: graph?.partial ?? false };
}

const widest = ({ files }: Reach): number => Math.max(0, ...files.map(({ users }) => users));

/** The band the reach asks for. It only ever raises: a small one says nothing about the risk. */
export const reachBand = (reach: Reach): RiskBand => (widest(reach) >= WIDE_USE ? 'medium' : 'low');

const NOT_COUNTED = 'unknown, the imports of the project could not be read';
/** For a job whose checks ran before the spine counted this. */
export const NO_READ_FIRST = 'Not counted for this job.\n';

/** The reach in one line without paths, for the reasons of the band. */
export function reachLine(reach: Reach): string {
  if (!reach.counted) return NOT_COUNTED;
  const users = widest(reach);
  const some = reach.partial ? 'at least ' : '';
  const most = `the most used changed file is used by ${some}${String(users)} other files`;
  const unknown =
    reach.unknown.length === 0
      ? ''
      : `; unknown for ${String(reach.unknown.length)} of ${String(reach.files.length)} changed files`;
  return `${most}${unknown}`;
}

const MAX_LISTED = 10;

/** A path as one line, so a file name cannot add a line of its own. */
export const oneLine = (path: string): string => printable(path).replace(/[\n\t]/g, '?');

function whyFirst({ band, rules, users, dependents, offerChanged }: FileReach): string {
  const others = dependents > users ? `, ${String(dependents)} with those through others` : '';
  return [
    ...(rules.length > 0 ? [`${band} by the rules ${rules.join(', ')}`] : []),
    ...(users > 0 ? [`used by ${String(users)} ${users === 1 ? 'file' : 'files'}${others}`] : []),
    ...(users > 0 && offerChanged ? ['what it offers them changed'] : []),
  ].join('; ');
}

const more = (left: number): readonly string[] => (left > 0 ? [`- and ${String(left)} more`] : []);

/** What a person reads first: the files with a rule of their own, then the most used ones. */
export function readFirst(reach: Reach): string {
  const telling = reach.files
    .filter(({ rules, users }) => rules.length > 0 || users > 0)
    .toSorted(
      (a, b) =>
        bandRank(b.band) - bandRank(a.band) || b.users - a.users || b.dependents - a.dependents,
    );
  const listed = telling
    .slice(0, MAX_LISTED)
    .map((file) => `- ${oneLine(file.path)}: ${whyFirst(file)}`);
  const unknown = reach.unknown.slice(0, MAX_LISTED).map((path) => `- ${oneLine(path)}`);
  return [
    ...(listed.length > 0
      ? [...listed, ...more(telling.length - MAX_LISTED)]
      : [
          reach.counted
            ? 'No changed file has a rule of its own or is imported by another file.'
            : 'No changed file has a rule of its own.',
        ]),
    ...(reach.counted ? [] : ['', `Who uses the changed files is ${NOT_COUNTED}.`]),
    ...(reach.counted && unknown.length > 0
      ? [
          '',
          'Who uses these files does not show in imports:',
          ...unknown,
          ...more(reach.unknown.length - MAX_LISTED),
        ]
      : []),
    ...(reach.partial
      ? ['', 'Some imports of the project could not be followed, so the numbers may be too low.']
      : []),
    '',
  ].join('\n');
}
