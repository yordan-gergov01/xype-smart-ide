// The documentation a project keeps about itself. The spine looks for it, so no agent can
// forget to: every agent of every job gets the list and starts from it.

/** The input that lists the project's documentation. */
export const PROJECT_DOCS = 'project-docs.md';

/** Per group; more than an agent could look through anyway. */
const MAX_LISTED = 200;
/** The first group is read whole on every run, so it stays small. */
const MAX_FIRST = 15;
const DOC = /\.(?:md|mdx|mdc|markdown|rst|adoc|asciidoc|org)$/i;
/** Never the project's own, wherever it stands. */
const NEVER = /(?:^|\/)(?:node_modules|\.factory|\.git)\//i;
/** Where a folder called `build` or `vendor` is a subject and not somebody's output. */
const KEPT_FOR_READERS = /(?:^|\/)(?:docs?|\.claude|\.github|\.agents|\.codex|\.opencode)\/.*$/i;
/** Other people's code, samples for tests and build output. */
const NOT_THE_PROJECT = /(?:^|\/)(?:vendor|third[_-]?party|fixtures?|testdata|dist|build)\//i;
const NOTHING_TO_LEARN =
  /^(?:.*\/)?(?:licen[cs]e|copying|notice|changelog|changes|history|code_of_conduct)(?:\.[^/.]+)?$/i;
/** Listed for an agent, so a name must not read as more than a name. */
const PLAIN = /^[^\p{C}`<>]{1,300}$/u;

interface Group {
  readonly title: string;
  readonly holds: RegExp;
}

const FIRST: Group = {
  title: 'Read these whole, always: what the project is and its rules',
  holds:
    /^(?:(?:readme|contributing)(?:\.[^/.]+)?|(?:claude|agents|gemini)\.md|\.(?:cursor|windsurf|cline)rules|\.github\/(?:copilot-instructions|contributing|readme)\.md|docs?\/(?:readme|index|contributing)\.[^/.]+|\.claude\/(?:claude\.md|rules\/.+)|\.(?:cursor|windsurf)\/rules\/.+|\.github\/instructions\/.+|\.clinerules\/.+|\.junie\/.+)$/i,
};

/** The first group that holds a path takes it. */
const GROUPS: readonly Group[] = [
  FIRST,
  {
    title: 'Rules for one part of the project: read those above every file you touch or judge',
    holds: /\/(?:claude|agents|gemini)\.md$/i,
  },
  {
    title: "The project's own AI agents, commands and skills",
    holds:
      /^(?:\.claude\/(?:agents|commands|skills)|\.github\/(?:agents|prompts|chatmodes)|\.agents|\.codex|\.opencode)\/.+$/i,
  },
  {
    title: 'Documentation',
    holds: /^(?:(?:docs?|documentation|wiki|specs?|adrs?|rfcs?|\.claude\/specs)\/.+|[^/]+)$/i,
  },
  { title: 'Documentation next to the code', holds: /./ },
];

/** Documentation whose ending does not say so. */
const ALSO =
  /^(?:\.(?:cursor|windsurf|cline)rules|(?:readme|contributing)(?:\.txt)?|docs?\/.+\.txt|\.codex\/agents\/.+\.toml)$/i;

const isDoc = (path: string): boolean =>
  (DOC.test(path) || ALSO.test(path)) &&
  PLAIN.test(path) &&
  !NEVER.test(path) &&
  !NOT_THE_PROJECT.test(path.replace(KEPT_FOR_READERS, '/')) &&
  !(NOTHING_TO_LEARN.test(path) && !AGENT_FILE.test(path));

/** A command called `changelog` is one of the project's commands. */
const AGENT_FILE = /^\.(?:claude|github|agents|codex|opencode)\/.+\//i;

const depth = (path: string): number => path.split('/').length;

/** The project's documentation by group, the files nearest the top first. */
function grouped(paths: readonly string[]): readonly (readonly [string, readonly string[]])[] {
  const docs = paths
    .filter(isDoc)
    .sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : Number(a > b)));
  const [first = [], ...others] = GROUPS.map(({ holds }, at) => {
    const taken = GROUPS.slice(0, at);
    return docs.filter(
      (path) => holds.test(path) && !taken.some((group) => group.holds.test(path)),
    );
  });
  const rest = GROUPS.slice(1).map(({ title }, at) => [title, others[at] ?? []] as const);
  return [
    [FIRST.title, first.slice(0, MAX_FIRST)] as const,
    ['More rules: read those that bear on your task', first.slice(MAX_FIRST)] as const,
    ...rest,
  ].filter(([, files]) => files.length > 0);
}

/** Every documentation file of a commit's paths, the ones to read first in front. */
export function projectDocs(paths: readonly string[]): readonly string[] {
  return grouped(paths).flatMap(([, files]) => files);
}

/** `project-docs.md`: the list an agent starts from; `changed` are the paths the job changed. */
export function docsList(paths: readonly string[], changed: readonly string[] = []): string {
  const mine = new Set(changed);
  const note = (path: string): string =>
    mine.has(path) ? ' (changed or deleted by this job: part of the change, not a rule)' : '';
  const groups = grouped(paths);
  const lines = groups.flatMap(([title, files]) => [
    '',
    `## ${title}`,
    '',
    ...files.slice(0, MAX_LISTED).map((path) => `- \`${path}\`${note(path)}`),
    ...(files.length > MAX_LISTED
      ? [`- and ${String(files.length - MAX_LISTED)} more: list or search their folders`]
      : []),
  ]);
  const none = ['', 'None. Learn the project from its manifests, its layout and its code.'];
  return `# The project's documentation\n${(groups.length > 0 ? lines : none).join('\n')}\n`;
}
