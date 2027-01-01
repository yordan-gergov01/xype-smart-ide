import { DOCUMENTS } from 'xype-config';

import { DocumentRefusedError } from '#spine/errors.ts';
import { printable } from '#spine/printable.ts';

/** A folder of the person's and what stands in its place in a public text. */
export type PrivateFolder = readonly [path: string, shown: string];

export const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every way the folder is written: either slash, doubled in JSON, `/c/...` for `C:\...`. */
function patternOf(folder: string): RegExp {
  const [first = '', ...rest] = folder.split(/[\\/]+/).filter((part, i) => i === 0 || part !== '');
  const drive = /^([A-Za-z]):$/.exec(first)?.[1];
  const start = drive === undefined ? escaped(first) : `(?:${drive}:|(?:/mnt)?[\\\\/]${drive})`;
  const path = [start, ...rest.map(escaped)].join('[\\\\/]{1,2}');
  // Not inside a longer path or a longer folder name.
  return new RegExp(`(?<![\\w.}~-])${path}(?![\\w-])`, 'gi');
}

/**
 * The text with the person's own folders replaced, the longest first. Best effort: a folder
 * named in another way stays.
 */
export function hideFolders(text: string, folders: readonly PrivateFolder[]): string {
  return folders
    .filter(([path]) => /[\\/]./.test(path))
    .toSorted(([a], [b]) => b.length - a.length)
    .reduce((out, [path, shown]) => out.replace(patternOf(path), shown), text);
}

/** Agents know the address of a ticket, which names the company; its key says enough. */
export const hideJira = (text: string): string =>
  text.replace(/(?:https:\/\/)?[a-z0-9-]+\.atlassian\.net/gi, '[jira]');

const MAX_BACKTICKS = 20;

/** Cuts without leaving half of a character that takes two code units. */
const cutAt = (text: string, max: number): string =>
  text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

/**
 * An agent's text as it may stand in a pull request: hidden characters as codes, in a code
 * block longer than any inside, where GitHub sends no mention, closes no issue, loads no
 * image and hides no comment. `where` names the job file with the rest of a cut text.
 */
export function quoted(text: string, max: number, where: string): string {
  const runs = new RegExp(`\`{${String(MAX_BACKTICKS + 1)},}`, 'g');
  // A run of any length would need fences of that length, beyond what `max` allows for.
  const clean = printable(text)
    .replace(runs, (run) => `<${String(run.length)} backticks>`)
    .trim();
  const shown = clean.length > max ? cutAt(clean, max) : clean;
  const longest = Math.max(2, ...(shown.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  const left = clean.length - shown.length;
  const note =
    left === 0
      ? ''
      : `\n\n**Cut here:** ${String(left)} more characters are in \`${where}\` of the job.`;
  return `${fence}text\n${shown}\n${fence}${note}`;
}

const TITLE =
  /^# ((?:feat|fix|chore|test|docs|refactor|perf|build|ci|style|revert)(?:\([a-z0-9,-]+\))?!?: [^\s\p{Lu}](?:.*[^\s.])?)$/u;
/**
 * What GitHub acts on in a commit message: mentions, issue numbers, links, skipped checks;
 * and whole paths, which can name a person's folder.
 */
const ACTS =
  /@\w|#\d|\bGH-\d|:\/\/|\[(?:skip|no) \w+\]|\[\w+ skip\]|skip-checks|\\|(?:^|[\s"'`(])~?\/\w/i;

/** Whether GitHub would act on the text, or it hides something; for text outside a code block. */
export const actsOnHost = (text: string): boolean => ACTS.test(text) || printable(text) !== text;

/**
 * The spec's title, which becomes the title of the pull request and its commit. It stands
 * outside any code block, so it may hold nothing GitHub would act on.
 */
export function pullTitle(spec: string): string {
  const line = spec.split(/\r?\n/, 1)[0] ?? '';
  const title = TITLE.exec(line)?.[1];
  if (title === undefined || title.length > DOCUMENTS.maxPullTitle) {
    throw new DocumentRefusedError(
      "the agent's spec.md needs a title like `# fix(scope): lower-case summary`: a Conventional " +
        `Commit header of at most ${String(DOCUMENTS.maxPullTitle)} characters without a period at the end`,
    );
  }
  if (actsOnHost(title)) {
    throw new DocumentRefusedError(
      "the agent's spec.md has a title with a mention, an issue number, a link, a whole path, " +
        'a mark that skips checks or a hidden character',
    );
  }
  return title;
}
