import { spawnSync } from 'node:child_process';

import { overlayFiles } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { boxJson, dockerfileFor, dockerfileFrom, isImage } from '#spine/box-setup.ts';
import { parseBoxSettings } from '#spine/box/settings.ts';
import { checksScript, installScript, isUnfilled, typedScript } from '#spine/checks-script.ts';
import { detectChecks } from '#spine/detect-checks.ts';
import type { ProjectFiles } from '#spine/project-files.ts';
import { localShell } from '#spine/testing/local-shell.ts';

/** A project given as its files' texts. */
function project(files: Readonly<Record<string, string>>): ProjectFiles {
  return {
    paths: Object.keys(files),
    text: (path) => Promise.resolve(files[path] ?? ''),
  };
}

const scripts = (...names: string[]): string =>
  JSON.stringify({ scripts: Object.fromEntries(names.map((name) => [name, 'x'])) });

/** Each kind of project: its files, and the lines its checks run in order. */
const KINDS: readonly [name: string, files: Record<string, string>, lines: string[]][] = [
  [
    'npm with a lockfile',
    { 'package.json': scripts('test', 'lint', 'deploy'), 'package-lock.json': '' },
    ['npm ci', 'npm run lint', 'npm run test'],
  ],
  [
    'npm with husky',
    { 'package.json': JSON.stringify({ scripts: { prepare: 'husky', test: 'x' } }) },
    ['export HUSKY=0', 'npm install --no-package-lock', 'npm run test'],
  ],
  [
    'npm without a lockfile',
    { 'package.json': scripts('test') },
    ['npm install --no-package-lock', 'npm run test'],
  ],
  [
    'pnpm',
    { 'package.json': scripts('typecheck', 'test'), 'pnpm-lock.yaml': '' },
    ['pnpm install --frozen-lockfile', 'pnpm run typecheck', 'pnpm run test'],
  ],
  [
    'classic yarn',
    { 'package.json': scripts('build'), 'yarn.lock': '' },
    ['yarn install --frozen-lockfile', 'yarn run build'],
  ],
  [
    'modern yarn',
    {
      'package.json': JSON.stringify({ packageManager: 'yarn@4.5.0', scripts: { test: 'x' } }),
      'yarn.lock': '',
    },
    ['yarn install --immutable', 'yarn run test'],
  ],
  [
    'bun',
    { 'package.json': scripts('test'), 'bun.lock': '' },
    ['bun install --frozen-lockfile', 'bun run test'],
  ],
  [
    'Python with pip',
    { 'requirements.txt': 'flask==3\n', 'tests/test_app.py': '', 'ruff.toml': '' },
    [
      'python3 -m venv .venv',
      '.venv/bin/python -m pip install --quiet -r requirements.txt',
      '.venv/bin/python -m pip install --quiet ruff pytest',
      '.venv/bin/python -m ruff check .',
      '.venv/bin/python -m pytest',
    ],
  ],
  [
    'a Python package with extras',
    {
      'pyproject.toml':
        '[project]\nname = "x"\n[project.optional-dependencies]\ndev = [\n  "pytest>=8",\n  "mypy",\n]\n[tool.mypy]\n[tool.pytest.ini_options]\n',
    },
    [
      'python3 -m venv .venv',
      `.venv/bin/python -m pip install --quiet -e '.[dev]'`,
      '.venv/bin/python -m mypy .',
      '.venv/bin/python -m pytest',
    ],
  ],
  [
    'uv',
    { 'pyproject.toml': '[project]\n[tool.pytest.ini_options]\n', 'uv.lock': '' },
    ['uv sync --frozen --all-extras --all-groups', 'uv run --frozen --with pytest pytest'],
  ],
  [
    'poetry',
    { 'pyproject.toml': '[tool.poetry]\n[tool.ruff]\n', 'poetry.lock': '' },
    [
      'poetry install --no-interaction',
      'poetry run python -m pip install --quiet ruff',
      'poetry run ruff check .',
    ],
  ],
  [
    'Django',
    {
      'requirements.txt': 'Django\nmypy-extensions\n',
      'manage.py': '',
      'shop/tests.py': '',
      'mypy.ini': '',
    },
    [
      'python3 -m venv .venv',
      '.venv/bin/python -m pip install --quiet -r requirements.txt',
      '.venv/bin/python -m pip install --quiet mypy',
      '.venv/bin/python -m mypy .',
      '.venv/bin/python manage.py test',
    ],
  ],
  [
    'a Python group that pip does not install',
    {
      'pyproject.toml':
        '[project]\n[dependency-groups]\ndev = ["pytest"]\n[tool.pytest.ini_options]\n',
    },
    [
      'python3 -m venv .venv',
      `.venv/bin/python -m pip install --quiet -e '.'`,
      '.venv/bin/python -m pip install --quiet pytest',
      '.venv/bin/python -m pytest',
    ],
  ],
  ['Go', { 'go.mod': 'module x\n' }, ['go mod download', 'go vet ./...', 'go test ./...']],
  [
    'a Rust workspace',
    { 'Cargo.toml': '[workspace]\n', 'Cargo.lock': '', 'crates/a/Cargo.toml': '[package]\n' },
    ['cargo fetch --locked', 'cargo test --workspace --locked'],
  ],
  [
    '.NET',
    { 'App.sln': '', 'src/App.Tests.csproj': '' },
    ['dotnet restore', 'dotnet test --no-restore'],
  ],
  [
    'Maven with a wrapper',
    { 'pom.xml': '', mvnw: '', 'a/pom.xml': '' },
    ['sh ./mvnw -B verify -DskipTests', 'sh ./mvnw -B -o verify'],
  ],
  [
    'Gradle',
    { 'build.gradle.kts': '', 'settings.gradle.kts': '' },
    ['gradle testClasses', 'gradle --offline check'],
  ],
  [
    'PHP',
    { 'composer.json': '{}', 'phpunit.xml.dist': '' },
    ['composer install --no-interaction --prefer-dist', 'vendor/bin/phpunit'],
  ],
  [
    'Ruby',
    { Gemfile: '', 'spec/a_spec.rb': '', '.rubocop.yml': '' },
    ['bundle install', 'bundle exec rubocop', 'bundle exec rspec'],
  ],
  [
    'PHP with a list of commands',
    { 'composer.json': JSON.stringify({ scripts: { test: ['@stan', 'pest'] } }) },
    ['composer install --no-interaction --prefer-dist', 'composer run-script test'],
  ],
  ['only a Makefile', { Makefile: 'test: build\n\t./run\n', 'main.zig': '' }, ['make test']],
];

const shell = localShell();

describe('detectChecks', () => {
  it.each(KINDS)('reads the checks of %s', async (_name, files, lines) => {
    const { found } = await detectChecks(project(files));
    expect(found.flatMap(({ install, checks }) => [...install, ...checks])).toEqual(lines);
    expect(isUnfilled(checksScript(found))).toBe(false);
    if (shell === undefined) throw new Error('no sh to check the scripts with');
    for (const script of [checksScript(found), installScript(found)]) {
      expect(spawnSync(shell, ['-n'], { input: script }).status).toBe(0);
    }
    expect(dockerfileFor(found)).toMatch(/\nFROM \S+\n/);
    expect(parseBoxSettings(boxJson(found)).commands.size).toBeGreaterThanOrEqual(1);
  });

  it('checks each part of a project in its own folder', async () => {
    const { found } = await detectChecks(
      project({
        'web app/package.json': scripts('test'),
        'api/pyproject.toml': '[tool.pytest]\n',
        'examples/demo/package.json': scripts('test'),
        'node_modules/x/package.json': scripts('test'),
        'a/b/c/d/package.json': scripts('test'),
      }),
    );
    expect(found.map(({ dir }) => dir)).toEqual(['web app', 'api']);
    expect(checksScript(found)).toContain("cd 'web app'");
  });

  it('says which parts it cannot check, and lets no parent hide them', async () => {
    const parts = Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [`web${String(i)}/package.json`, scripts('test')]),
    );
    const { found, leftOut } = await detectChecks(
      project({
        ...parts,
        'pyproject.toml': '[tool.black]\n',
        'api/requirements.txt': 'pytest\n',
        'api/tests/test_a.py': '',
        'tests/package.json': scripts('test'),
      }),
    );
    expect(found).toHaveLength(20);
    expect(leftOut).toEqual(['the project itself (Python)', 'api (Python)']);
    const python = { 'pyproject.toml': '[tool.ruff]\n', 'api/requirements.txt': '' };
    const two = await detectChecks(project({ ...python, 'api/tests/test_a.py': '' }));
    expect(two.found.map(({ dir, tests }) => [dir, tests])).toEqual([
      ['', false],
      ['api', true],
    ]);
  });

  it('reads a huge tree at once', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 100_000 }, (_, i) => [
        i % 10 === 0 ? `p${String(i)}/package.json` : `p${String(i)}/src/a.ts`,
        '',
      ]),
    );
    const started = Date.now();
    const { leftOut } = await detectChecks(project({ ...files, 'package.json': scripts('test') }));
    expect(leftOut.length).toBeGreaterThan(9000);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('reads a large manifest of blank lines at once', async () => {
    const files = { 'requirements.txt': '\n'.repeat(500_000), 'ruff.toml': '' };
    const started = Date.now();
    await detectChecks(project(files));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('never writes a name into the script that a shell could read as more than a name', async () => {
    const names = ["a'; rm -rf x; '", '$(id)', '-rf', '..', 'a\nb', '`id`'];
    const files = Object.fromEntries(names.map((n) => [`${n}/package.json`, scripts('test')]));
    expect((await detectChecks(project(files))).found).toEqual([]);
    const odd = JSON.stringify({ scripts: { 'test; id': 'x', test: 'y' } });
    const script = checksScript((await detectChecks(project({ 'package.json': odd }))).found);
    expect(script).not.toContain('id');
  });

  it('answers nothing when no manifest names a check', async () => {
    const none = { scripts: { test: 'echo "Error: no test specified" && exit 1' } };
    const files = { 'package.json': JSON.stringify(none), 'README.md': '', 'main.zig': '' };
    expect((await detectChecks(project(files))).found).toEqual([]);
    expect((await detectChecks(project({ 'package.json': 'not json' }))).found).toEqual([]);
  });

  it('says when the checks run no tests', async () => {
    const { found } = await detectChecks(
      project({ 'package.json': scripts('lint'), 'go/go.mod': '', 'go/a_test.go': '' }),
    );
    expect(found.map(({ tests }) => tests)).toEqual([false, true]);
  });
});

describe('the box setup proposes', () => {
  const found = async (files: Record<string, string>) => (await detectChecks(project(files))).found;

  it('names each check once, as a command that takes words', async () => {
    const both = await found({
      'web/package.json': scripts('test', 'lint'),
      'web/package-lock.json': '',
      'api/requirements.txt': 'pytest\n',
      'api/tests/test_a.py': '',
    });
    const { commands, hosts } = parseBoxSettings(boxJson(both));
    expect(hosts).toContain('pypi.org');
    expect(hosts).not.toContain('proxy.golang.org');
    expect([...commands].map(([name, { run, dir }]) => [name, run, dir])).toEqual([
      ['web-lint', 'npm run lint --', 'web'],
      ['web-test', 'npm run test --', 'web'],
      ['web-tool', 'npx --no-install', 'web'],
      ['web-add-library', 'npm install', 'web'],
      ['api-pytest', '.venv/bin/python -m pytest', 'api'],
      ['api-module', '.venv/bin/python -m', 'api'],
    ]);
    expect(commands.get('web-add-library')?.network).toBe(true);
    expect(commands.get('web-test')).toMatchObject({ args: true, network: false });
    expect(dockerfileFor(both)).toMatch(/FROM node:\S+\nCOPY --from=python:/);
  });

  it('leaves a mix no single image has to the person', async () => {
    const mix = await found({ 'go.mod': '', 'web/package.json': scripts('test') });
    expect(dockerfileFor(mix)).toBeUndefined();
  });

  it('takes only a name for an image a person types', () => {
    expect(dockerfileFrom('debian:12')).toMatch(/\nFROM debian:12\n$/);
    expect(['debian:12', 'ghcr.io/a/b:1.2'].every(isImage)).toBe(true);
    expect(['', 'a b', 'a\nRUN x', '--platform=x y', '$(id)'].some(isImage)).toBe(false);
  });
});

describe('checks.sh', () => {
  it('counts the template, comments and blanks as not filled in', () => {
    expect(isUnfilled('')).toBe(true);
    expect(isUnfilled('#!/bin/sh\n# later\n\r\nset -eu\n')).toBe(true);
    expect(typedScript('# later\n\n')).toBeUndefined();
    expect(isUnfilled('set -eu; npm test\n')).toBe(false);
    expect(isUnfilled('set -e && npm test\n')).toBe(false);
    expect(isUnfilled(typedScript('zig build test') ?? '')).toBe(false);
  });

  it('knows the template of the deep checks from filled in ones', () => {
    const text = overlayFiles().find(({ name }) => name === 'deep-checks.sh')?.content ?? '';
    expect(isUnfilled(text, 'deep-checks.sh')).toBe(true);
    expect(isUnfilled(text.replaceAll('\n', '\r\n'), 'deep-checks.sh')).toBe(true);
    expect(isUnfilled(`${text}npx stryker run\n`, 'deep-checks.sh')).toBe(false);
  });

  it.runIf(shell !== undefined)('stops at the first command that fails', () => {
    const steps = { toolchain: 'x', dir: '', install: [], tests: true };
    const script = checksScript([
      { ...steps, checks: ['echo one', 'false', 'echo two'] },
      { ...steps, checks: ['echo three'] },
    ]);
    const { status, stdout } = spawnSync(shell ?? '', [], { input: script, encoding: 'utf8' });
    expect(status).not.toBe(0);
    expect(stdout).toBe('one\n');
  });

  it.runIf(shell !== undefined)('stops at a typed line whose first half fails', () => {
    const script = typedScript('false && true\necho two');
    const { status, stdout } = spawnSync(shell ?? '', [], { input: script, encoding: 'utf8' });
    expect([status === 0, stdout]).toEqual([false, '']);
  });
});
