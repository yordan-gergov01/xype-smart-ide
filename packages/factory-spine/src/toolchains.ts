// What a project's own files say about how it is checked. Every command here is fixed text
// or built from fixed words: names a project chooses only decide which of them are used.

/** One folder of the project that holds a manifest. */
export interface Folder {
  /** File names directly in the folder. */
  readonly names: ReadonlySet<string>;
  /** Paths below the folder, relative to it, without folders that have this manifest too. */
  readonly below: readonly string[];
  /** The text of a file in the folder; '' when it has none. */
  readonly text: (name: string) => string;
}

export interface Commands {
  /** Fetches everything the checks need, which then run without a network. */
  readonly install: readonly string[];
  /** Fail when something is wrong; without any the folder is not checked. */
  readonly checks: readonly string[];
  /** One of `checks` runs tests. */
  readonly tests: boolean;
}

export interface Toolchain {
  readonly name: string;
  readonly manifest: RegExp;
  /** The manifest also speaks for the folders below it. */
  readonly covers: (folder: Folder) => boolean;
  /** Folders named like tests can be a part of the project, not only its test code. */
  readonly inTestFolders?: true;
  /** The files `commands` reads. */
  readonly reads: readonly string[];
  readonly commands: (folder: Folder) => Commands;
}

const always = (): boolean => true;
const has = ({ below }: Folder, file: RegExp): boolean => below.some((path) => file.test(path));

function jsonOf(text: string): Readonly<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    return typeof value === 'object' && value !== null ? { ...value } : {};
  } catch {
    return {};
  }
}

/** The names of the scripts that do something; npm's placeholder test only fails. */
function scriptsOf(manifest: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const { scripts } = manifest;
  if (typeof scripts !== 'object' || scripts === null) return new Set();
  const real = Object.entries(scripts).filter(
    // Composer also takes a list of commands.
    ([, line]) =>
      Array.isArray(line)
        ? line.length > 0
        : typeof line === 'string' && line !== '' && !line.includes('no test specified'),
  );
  return new Set(real.map(([name]) => name));
}

const NODE_CHECKS = ['lint', 'typecheck', 'type-check', 'check-types', 'build', 'test'] as const;

/** The package manager by its lockfile or the manifest's `packageManager`. */
function nodeInstall({ names }: Folder, manager: string): readonly [string, string] {
  const uses = (name: string, ...locks: string[]): boolean =>
    manager.startsWith(`${name}@`) || locks.some((lock) => names.has(lock));
  if (uses('pnpm', 'pnpm-lock.yaml')) return ['pnpm', 'pnpm install --frozen-lockfile'];
  if (uses('bun', 'bun.lock', 'bun.lockb')) return ['bun', 'bun install --frozen-lockfile'];
  if (uses('yarn', 'yarn.lock')) {
    const modern = names.has('.yarnrc.yml') || /^yarn@[2-9]/.test(manager);
    return ['yarn', `yarn install ${modern ? '--immutable' : '--frozen-lockfile'}`];
  }
  const locked = names.has('package-lock.json') || names.has('npm-shrinkwrap.json');
  return ['npm', locked ? 'npm ci' : 'npm install --no-package-lock'];
}

const node: Toolchain = {
  name: 'Node.js',
  manifest: /^package\.json$/,
  covers: ({ names, text }) =>
    names.has('pnpm-workspace.yaml') || 'workspaces' in jsonOf(text('package.json')),
  reads: ['package.json'],
  commands: (folder) => {
    const manifest = jsonOf(folder.text('package.json'));
    const manager = typeof manifest.packageManager === 'string' ? manifest.packageManager : '';
    const [program, install] = nodeInstall(folder, manager);
    const scripts = scriptsOf(manifest);
    const checks = NODE_CHECKS.filter((name) => scripts.has(name));
    return {
      // Its hooks would run on commits, which nobody makes in the box.
      install: [
        ...(folder.text('package.json').includes('husky') ? ['export HUSKY=0'] : []),
        install,
      ],
      checks: checks.map((name) => `${program} run ${name}`),
      tests: scripts.has('test'),
    };
  },
};

const REQUIREMENTS = [
  'requirements.txt',
  'requirements-dev.txt',
  'requirements-test.txt',
  'dev-requirements.txt',
  'test-requirements.txt',
];
/** The project's own Python in the box. */
const VENV = '.venv/bin/python';
const EXTRAS = ['dev', 'test', 'tests'];

/** One check: a module to run, or for `script` a file of the project. */
interface PythonCheck {
  readonly tool: string;
  readonly args: string;
  readonly script?: true;
}

/** What the project is set up for: linters by their settings, tests by files or settings. */
function pythonChecks(folder: Folder): readonly PythonCheck[] {
  const { names, text } = folder;
  const project = text('pyproject.toml');
  const uses = (tool: string, ...files: string[]): boolean =>
    project.includes(`[tool.${tool}`) || files.some((file) => names.has(file));
  const django = names.has('manage.py') && has(folder, /(?:^|\/)tests?(?:\.py$|\/|_)/);
  const pytest = uses('pytest', 'pytest.ini') || has(folder, /(?:^|\/)test_[^/]*\.py$|_test\.py$/);
  const tests: PythonCheck[] = [];
  if (django && !uses('pytest', 'pytest.ini')) {
    tests.push({ tool: 'django', args: 'manage.py test', script: true });
  } else if (pytest) tests.push({ tool: 'pytest', args: 'pytest' });
  return [
    ...(uses('ruff', 'ruff.toml', '.ruff.toml') ? [{ tool: 'ruff', args: 'ruff check .' }] : []),
    ...(uses('mypy', 'mypy.ini', '.mypy.ini') ? [{ tool: 'mypy', args: 'mypy .' }] : []),
    ...tests,
  ];
}

/** `text` names the package as a dependency: at the start of a line or of a quoted entry. */
const dependsOn = (text: string, name: string): boolean =>
  new RegExp(`(?:^|["'])${name}(?![\\w.-])`, 'm').test(text);

/** The extras of `pyproject.toml` for development, with the lines that list their packages. */
function extrasOf(project: string): ReadonlyMap<string, string> {
  const [, section = ''] = project.split('[project.optional-dependencies]');
  const entries = (section.split(/^\[/m)[0] ?? '').split(/^(?=[\w-]+ *=)/m);
  return new Map(
    EXTRAS.flatMap((name) => {
      const entry = entries.find((text) => new RegExp(`^${name} *=`).test(text));
      return entry === undefined ? [] : [[name, entry]];
    }),
  );
}

const missingOf = (checks: readonly PythonCheck[], known: string): readonly string[] =>
  checks
    .filter(({ tool, script }) => script !== true && !dependsOn(known, tool))
    .map(({ tool }) => tool);

function withPip({ names, text }: Folder, checks: readonly PythonCheck[]): readonly string[] {
  const pip = `${VENV} -m pip install --quiet`;
  const files = REQUIREMENTS.filter((name) => names.has(name));
  const project = text('pyproject.toml');
  const extras = extrasOf(project);
  const asPackage = /^\[project\]/m.test(project) || names.has('setup.py');
  // Only what is really installed counts, not a dependency group pip leaves out.
  const known = [...files.map(text), ...(asPackage ? extras.values() : [])].join('\n');
  const missing = missingOf(checks, known);
  const wanted = extras.size > 0 ? `[${[...extras.keys()].join(',')}]` : '';
  return [
    'python3 -m venv .venv',
    ...files.map((name) => `${pip} -r ${name}`),
    ...(asPackage ? [`${pip} -e '.${wanted}'`] : []),
    ...(missing.length > 0 ? [`${pip} ${missing.join(' ')}`] : []),
  ];
}

const python: Toolchain = {
  name: 'Python',
  manifest: /^(?:pyproject\.toml|requirements\.txt|setup\.py)$/,
  covers: ({ text }) => text('pyproject.toml').includes('[tool.uv.workspace]'),
  reads: ['pyproject.toml', ...REQUIREMENTS],
  commands: (folder) => {
    const found = pythonChecks(folder);
    const project = folder.text('pyproject.toml');
    const missing = missingOf(found, project);
    const tests = found.some(({ tool }) => tool === 'pytest' || tool === 'django');
    const lines = (run: string, script: string): readonly string[] =>
      found.map((check) => `${check.script === true ? script : run} ${check.args}`);
    if (folder.names.has('uv.lock')) {
      const extra = missing.map((tool) => ` --with ${tool}`).join('');
      const run = `uv run --frozen${extra}`;
      const install = ['uv sync --frozen --all-extras --all-groups'];
      return { install, checks: lines(run, `${run} python`), tests };
    }
    if (folder.names.has('poetry.lock') || project.includes('[tool.poetry]')) {
      const add = `poetry run python -m pip install --quiet ${missing.join(' ')}`;
      const install = ['poetry install --no-interaction', ...(missing.length > 0 ? [add] : [])];
      return { install, checks: lines('poetry run', 'poetry run python'), tests };
    }
    return { install: withPip(folder, found), checks: lines(`${VENV} -m`, VENV), tests };
  },
};

/** A toolchain whose own command builds and tests. */
function fixed(
  name: string,
  manifest: RegExp,
  checks: (folder: Folder) => readonly string[],
  more: Partial<Toolchain> & {
    readonly testFile: RegExp;
    readonly install: (folder: Folder) => readonly string[];
  },
): Toolchain {
  const { testFile, install, ...rest } = more;
  const commands = (folder: Folder): Commands => ({
    install: install(folder),
    checks: checks(folder),
    tests: has(folder, testFile),
  });
  return { name, manifest, covers: always, reads: [], commands, ...rest };
}

const mavenOf = (names: ReadonlySet<string>): string => (names.has('mvnw') ? 'sh ./mvnw' : 'mvn');
const gradleOf = (names: ReadonlySet<string>): string =>
  names.has('gradlew') ? 'sh ./gradlew' : 'gradle';
const JVM_TEST = /(?:^|\/)src\/[^/]*test[^/]*\//i;

const go = fixed('Go', /^go\.mod$/, () => ['go vet ./...', 'go test ./...'], {
  testFile: /_test\.go$/,
  install: () => ['go mod download'],
  covers: () => false,
});
const rust = fixed(
  'Rust',
  /^Cargo\.toml$/,
  ({ names, text }) => {
    const all = /^\[workspace/m.test(text('Cargo.toml')) ? ' --workspace' : '';
    return [`cargo test${all}${names.has('Cargo.lock') ? ' --locked' : ''}`];
  },
  // Rust tests live inside the code, so their absence cannot be seen from the names.
  {
    testFile: /\.rs$/,
    install: ({ names }) => [`cargo fetch${names.has('Cargo.lock') ? ' --locked' : ''}`],
    covers: ({ text }) => /^\[workspace/m.test(text('Cargo.toml')),
    reads: ['Cargo.toml'],
  },
);
const dotnet = fixed(
  '.NET',
  /(?:\.slnx?|tests?\.[cf]sproj)$/i,
  () => ['dotnet test --no-restore'],
  {
    testFile: /tests?\.[cf]sproj$/i,
    install: () => ['dotnet restore'],
    inTestFolders: true,
  },
);
const maven = fixed('Maven', /^pom\.xml$/, ({ names }) => [`${mavenOf(names)} -B -o verify`], {
  testFile: JVM_TEST,
  // Only a real build fetches every plugin it uses.
  install: ({ names }) => [`${mavenOf(names)} -B verify -DskipTests`],
});
const gradle = fixed(
  'Gradle',
  /^(?:build|settings)\.gradle(?:\.kts)?$/,
  ({ names }) => [`${gradleOf(names)} --offline check`],
  { testFile: JVM_TEST, install: ({ names }) => [`${gradleOf(names)} testClasses`] },
);

const php: Toolchain = {
  name: 'PHP',
  manifest: /^composer\.json$/,
  covers: () => false,
  reads: ['composer.json'],
  commands: ({ names, text }) => {
    const scripts = scriptsOf(jsonOf(text('composer.json')));
    const unit = names.has('phpunit.xml') || names.has('phpunit.xml.dist');
    const checks = ['lint', 'test'].filter((name) => scripts.has(name));
    return {
      install: ['composer install --no-interaction --prefer-dist'],
      checks: [
        ...checks.map((name) => `composer run-script ${name}`),
        ...(unit && !scripts.has('test') ? ['vendor/bin/phpunit'] : []),
      ],
      tests: unit || scripts.has('test'),
    };
  },
};

const ruby: Toolchain = {
  name: 'Ruby',
  manifest: /^Gemfile$/,
  covers: () => false,
  reads: [],
  commands: ({ names, below }) => {
    const spec = below.some((path) => path.startsWith('spec/') && path.endsWith('_spec.rb'));
    const rake = names.has('Rakefile') && below.some((path) => path.startsWith('test/'));
    const tests = spec ? ['bundle exec rspec'] : rake ? ['bundle exec rake test'] : [];
    return {
      install: ['bundle install'],
      checks: [...(names.has('.rubocop.yml') ? ['bundle exec rubocop'] : []), ...tests],
      tests: tests.length > 0,
    };
  },
};

export const TOOLCHAINS: readonly Toolchain[] = [
  node,
  python,
  go,
  rust,
  dotnet,
  maven,
  gradle,
  php,
  ruby,
];

/** For a project none of them knows: its Makefile's own `check` or `test`. */
export const MAKE: Toolchain = {
  name: 'Make',
  manifest: /^(?:GNUmakefile|[Mm]akefile)$/,
  covers: always,
  reads: ['GNUmakefile', 'Makefile', 'makefile'],
  commands: ({ text }) => {
    const rules = ['GNUmakefile', 'Makefile', 'makefile'].map(text).join('\n');
    const target = ['check', 'test'].find((name) =>
      new RegExp(`^${name}\\s*:(?!=)`, 'm').test(rules),
    );
    return {
      install: [],
      checks: target === undefined ? [] : [`make ${target}`],
      tests: target !== undefined,
    };
  },
};
