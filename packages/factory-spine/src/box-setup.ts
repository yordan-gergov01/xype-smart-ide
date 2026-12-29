import type { FolderChecks } from '#spine/detect-checks.ts';

/** The official image with each toolchain's tools; all have `sh` and `git`. */
const IMAGES: Readonly<Record<string, string>> = {
  'Node.js': 'node:24-bookworm',
  Python: 'python:3.12-bookworm',
  Go: 'golang:1-bookworm',
  Rust: 'rust:1-bookworm',
  '.NET': 'mcr.microsoft.com/dotnet/sdk:9.0',
  Maven: 'maven:3-eclipse-temurin-21',
  Gradle: 'gradle:8-jdk21',
  PHP: 'composer:2',
  Ruby: 'ruby:3-bookworm',
  Make: 'buildpack-deps:bookworm',
};

const HEAD = `# The closed box in which the factory runs this project's commands (ADR-0058). It is built
# from this text alone. The image needs sh and git, and the tools of the project; the
# project's libraries are installed by install.sh.
`;

/** Tools the images do not have, by the first word of an install line. */
const ADDED: readonly (readonly [RegExp, string])[] = [
  [/^pnpm /, 'RUN npm install --global pnpm'],
  [/^bun /, 'RUN npm install --global bun'],
  [/^yarn .*--immutable/, 'RUN npm install --global --force corepack && corepack enable'],
  [/^uv /, 'RUN pip install --no-cache-dir uv'],
  [/^poetry /, 'RUN pip install --no-cache-dir poetry'],
];

/** `box.Dockerfile` on an image a person named. */
export const dockerfileFrom = (image: string): string => `${HEAD}FROM ${image}\n`;

/** An image's name, as Docker reads it, and nothing else on the line. */
export const isImage = (text: string): boolean =>
  /^[a-z0-9][a-z0-9._\-/:]{0,200}(?:@sha256:[0-9a-f]{64})?$/.test(text);

/**
 * `box.Dockerfile` for what was found; undefined for a mix of languages no single image has,
 * which a person has to settle.
 */
export function dockerfileFor(found: readonly FolderChecks[]): string | undefined {
  const kinds = [...new Set(found.map(({ toolchain }) => toolchain))];
  const [first = '', ...rest] = kinds;
  const image = IMAGES[first];
  const installs = found.flatMap(({ install }) => install);
  const added = ADDED.filter(([tool]) => installs.some((line) => tool.test(line)));
  const lines = added.map(([, line]) => `${line}\n`).join('');
  if (image !== undefined && rest.length === 0) return `${dockerfileFrom(image)}${lines}`;
  if (kinds.length !== 2 || !kinds.includes('Node.js') || !kinds.includes('Python')) {
    return undefined;
  }
  // Both images are built on the same Debian, and each keeps its language in /usr/local.
  const python = `COPY --from=${IMAGES.Python ?? ''} /usr/local/ /usr/local/\nRUN ldconfig\n`;
  return `${dockerfileFrom(IMAGES['Node.js'] ?? '')}${python}${lines}`;
}

interface Named {
  readonly name: string;
  readonly run: string;
  readonly network?: true;
  readonly about?: string;
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 30);

/** A check as a command of its own, to which an agent may add words. */
function named(line: string): Named {
  const script = /^(\w+) (?:run|run-script) ([\w-]+)$/.exec(line);
  if (script !== null) {
    // npm keeps the words for itself unless told that they are the script's.
    return { name: slug(script[2] ?? ''), run: script[1] === 'npm' ? `${line} --` : line };
  }
  const module = /-m (\w+)/.exec(line)?.[1];
  const words = line.replace(
    /^sh |^(?:uv run|poetry run|bundle exec)(?: --\S+(?: \w+(?= \w))?)* /,
    '',
  );
  return { name: slug(module ?? words.split(' ').slice(0, 2).join(' ')), run: line };
}

/** What agents need besides the checks: single tools, and a new library the spec asks for. */
function extras({ toolchain, install }: FolderChecks): readonly Named[] {
  if (toolchain === 'Node.js') {
    const line = install.at(-1) ?? '';
    const tool = /^(npm|pnpm|yarn|bun) /.exec(line)?.[1] ?? 'npm';
    const about = 'runs a tool the project has installed, such as `vitest run FILE` or `prettier`';
    return [
      { name: 'tool', run: 'npx --no-install', about },
      {
        name: 'add-library',
        run: tool === 'npm' ? 'npm install' : `${tool} add`,
        network: true,
        about: 'adds a library to the project; only when the spec asks for it',
      },
    ];
  }
  if (toolchain === 'Python' && install.some((line) => line.startsWith('.venv/'))) {
    const about = 'runs a module the project has installed, such as `pytest FILE`';
    return [{ name: 'module', run: '.venv/bin/python -m', about }];
  }
  return [];
}

/** Where each toolchain fetches from. Only a project's own can be reached during its install. */
const HOSTS: Readonly<Record<string, readonly string[]>> = {
  'Node.js': ['registry.npmjs.org', 'registry.yarnpkg.com'],
  Python: ['pypi.org', 'files.pythonhosted.org'],
  Go: ['proxy.golang.org', 'sum.golang.org'],
  Rust: ['index.crates.io', 'static.crates.io'],
  '.NET': ['api.nuget.org'],
  Maven: ['repo.maven.apache.org', 'repo1.maven.org'],
  Gradle: [
    'repo.maven.apache.org',
    'repo1.maven.org',
    'plugins.gradle.org',
    'plugins-artifacts.gradle.org',
    'services.gradle.org',
  ],
  PHP: ['repo.packagist.org'],
  Ruby: ['rubygems.org', 'index.rubygems.org'],
};

/** `box.json` for what was found. */
export function boxJson(found: readonly FolderChecks[]): string {
  const commands: Record<string, object> = {};
  const hosts = [...new Set(found.flatMap(({ toolchain }) => HOSTS[toolchain] ?? []))];
  for (const folder of found) {
    const lead = found.length > 1 && folder.dir !== '' ? `${slug(folder.dir)}-` : '';
    for (const { name, ...command } of [...folder.checks.map(named), ...extras(folder)]) {
      const base = `${lead}${name}`.slice(0, 36);
      let free = base;
      for (let i = 2; free in commands || free === ''; i += 1)
        free = `${base || 'run'}-${String(i)}`;
      commands[free] = { ...command, ...(folder.dir !== '' && { dir: folder.dir }), args: true };
    }
  }
  return `${JSON.stringify({ commands, hosts }, null, 2)}\n`;
}
