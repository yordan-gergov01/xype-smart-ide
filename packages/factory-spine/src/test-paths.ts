const EXTENSIONS =
  'c?m?[jt]sx?|py|rs|go|java|kts?|cs|fs|rb|php|swift|scala|dart|exs?|vue|svelte|sh';
/** Files with code in them, by their extension. */
export const CODE = new RegExp(`\\.(?:${EXTENSIONS})$`, 'i');
export const TEST_FILE = new RegExp(
  '(?:^|/)(?:tests?|__tests__)/|(?:^|/)test_[^/]*$|' +
    `(?:(?:^|/)spec/.*|[._-](?:test|spec))\\.(?:${EXTENSIONS})$`,
  'i',
);

/** Folders and names that hold what tests need, next to the test files themselves. */
const SUPPORT =
  /(?:^|\/)(?:__(?:snapshots|mocks|fixtures)__|testing|test[_-]?(?:data|utils?|helpers|support)|fixtures|e2e|cypress)\/|(?:^|\/)conftest\.py$|(?:^|\/)[^/]+(?:(?:Test|Tests|IT)\.(?:java|kt|cs|swift|php)|\.snap)$/;

/** Files whose only purpose is to say which tests run and how. */
const RUNNER =
  /(?:^|\/)(?:(?:vite|vitest|jest|karma|playwright|cypress|babel)\.[^/]+|\.mocharc[^/]*|(?:pytest|tox)\.ini|phpunit\.xml[^/]*|setup\.cfg|\.rspec)$/i;
/** Files that hold such settings among others, and how those lines look. */
const MIXED = /(?:^|\/)(?:package\.json|pyproject\.toml)$/i;
const RUNNERS = 'vitest|jest|mocha|ava|karma|playwright|cypress|pytest|node --test';
const MIXED_LINE = new RegExp(
  [
    // package.json: a test script, a script that starts a runner, a runner's own block.
    '"(?:pre|post)?test(?:[:_-][^"]*)?"\\s*:',
    `:\\s*"(?:[^"]*\\s)?(?:${RUNNERS})(?:[\\s"]|$)`,
    '"(?:jest|vitest|mocha|ava|nyc|c8)"\\s*:\\s*[{[]',
    '"(?:exclude|test(?:Match|Regex|PathIgnorePatterns)|modulePathIgnorePatterns)"\\s*:',
    // pyproject.toml
    '\\[tool\\.(?:pytest|coverage|tox|hatch\\.envs)',
    '^\\s*(?:addopts|testpaths|norecursedirs|python_(?:files|classes|functions)|collect_ignore\\w*)\\s*=',
  ].join('|'),
  'i',
);

/** What builds, installs or runs the project: never the test writer's to change. */
const SETTINGS =
  /(?:^|\/)(?:[^/]+\.(?:config|conf|workspace)\.[^/]+|[^/]*\.?lock|(?:ts|js)config[^/]*\.json|package(?:-lock)?\.json|pnpm-(?:lock|workspace)\.yaml|makefile|[^/]*dockerfile[^/]*|[^/]*compose[^/]*\.ya?ml|requirements[^/]*\.txt|setup\.py|pyproject\.toml|go\.(?:mod|sum|work)|cargo\.toml|pom\.xml|[^/]+\.gradle(?:\.kts)?|[^/]+\.(?:cs|fs|vb)proj|gemfile|composer\.json)$/i;

const HIDDEN = /(?:^|\/)\.[^/]/;
/** A test by its own name, whatever else the name says (`app.config.spec.ts`). */
const NAMED_TEST = new RegExp(`(?:[._-](?:test|spec)|(?:^|/)test_[^/]*)\\.(?:${EXTENSIONS})$`, 'i');
/** Below these a manifest belongs to a sample project, not to this one. */
const SAMPLES = /(?:^|\/)(?:fixtures|__fixtures__|testdata)\//;

/** True for tests and for what only tests use: the files the test writer may write. */
export function isTestPath(path: string): boolean {
  if (HIDDEN.test(path)) return false;
  if (NAMED_TEST.test(path) || SAMPLES.test(path)) return true;
  if (SETTINGS.test(path) || RUNNER.test(path)) return false;
  return TEST_FILE.test(path) || SUPPORT.test(path);
}

/** True when a change of these lines in `path` can decide which tests run. */
export function changesTestSettings(path: string, lines: readonly string[]): boolean {
  if (NAMED_TEST.test(path) || SAMPLES.test(path)) return false;
  if (RUNNER.test(path)) return true;
  return MIXED.test(path) && lines.some((line) => MIXED_LINE.test(line));
}
