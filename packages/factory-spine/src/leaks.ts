import type { AddedLines } from '#spine/escape-hatches.ts';

/** Sign-in values with a shape of their own; ordinary text and hashes do not match. */
const SHAPES: readonly (readonly [string, RegExp])[] = [
  ['a private key', /-----BEGIN (?:[A-Z0-9]+ ){0,3}PRIVATE KEY(?: BLOCK)?-----/],
  ['a GitHub token', /gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50}/],
  ['an Anthropic token', /sk-ant-[A-Za-z0-9_-]{20}/],
  ['an OpenAI key', /sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40}|sk-[A-Za-z0-9]{48}/],
  ['an AWS key', /(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])/],
  ['a Google key', /AIza[0-9A-Za-z_-]{35}/],
  ['a Slack token', /xox[abeprs]-[A-Za-z0-9-]{10}/],
  ['an npm token', /npm_[A-Za-z0-9]{36}/],
  ['an Atlassian token', /ATATT3[A-Za-z0-9_=-]{20}/],
  ['a GitLab token', /glpat-[A-Za-z0-9_-]{20}/],
];

const ENV_FILE =
  /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)(?:\.[^/]*)?|\.envrc|[^/]+\.env)$/i;

/** Whether a file is one for settings of a machine, which often hold secrets. */
export const isEnvFile = (path: string): boolean => ENV_FILE.test(path);

/** The kinds of sign-in values a text holds; never the values. */
export function leaksIn(text: string): readonly string[] {
  return SHAPES.filter(([, shape]) => shape.test(text)).map(([kind]) => kind);
}

/** The text, or a note in its place: an agent chooses names, so one could carry such a value. */
export const withoutLeaks = (text: string): string =>
  leaksIn(text).length > 0 ? 'withheld: it looks like it holds a sign-in value' : text;

/** The text with its JSON escapes (`\\u005f`) read, which would hide a value from `leaksIn`. */
function unescaped(text: string): string {
  return text.replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

/** The kinds of sign-in values in a text, also behind JSON escapes. */
export const leaksInJson = (text: string): readonly string[] =>
  leaksIn(`${text}\n${unescaped(text)}`);

/**
 * What a change would publish that it must not: the pull request can be public the moment it
 * is pushed, before a person has read it. `existing` are the project's own files, which may
 * include an environment file without secrets. A last net for known shapes, not a full scan.
 */
export function leaksOf(added: AddedLines, existing: readonly string[]): readonly string[] {
  const known = new Set(existing);
  const found = new Set<string>();
  for (const [path, lines] of added) {
    if (isEnvFile(path) && !known.has(path)) found.add('a new environment file');
    for (const kind of leaksIn(lines.join('\n'))) found.add(kind);
  }
  return [...found].sort();
}
