import { describe, expect, it } from 'vitest';

import { ImportGraph } from '#spine/import-graph.ts';

/** The graph of a project whose files hold these lines; settings are found by their name. */
function graphOf(files: Readonly<Record<string, string>>): ImportGraph {
  const all = Object.entries(files);
  const settings = all.filter(([path]) => /(?:package|[jt]sconfig[^/]*)\.json$/.test(path));
  return new ImportGraph({
    paths: Object.keys(files),
    imports: new Map(
      all
        .filter(([path]) => !path.endsWith('.json'))
        .map(([path, text]) => [path, text.split('\n')]),
    ),
    settings: new Map(settings),
  });
}

const users = (graph: ImportGraph, path: string): string[] => [...graph.users(path)].sort();

describe('ImportGraph for JavaScript and TypeScript', () => {
  it.each([
    ['a name with its ending', "import { a } from './a.ts';"],
    ['a name without one', 'import a from "./a"'],
    ['the name it gets when built', "import { a } from './a.js';"],
    ['the last line of a long import', "} from './a';"],
    ['an export', "export * from './a';"],
    ['an import for its effect', "import './a';"],
    ['an import while it runs', "const { a } = await import('./a');"],
    ['require', "const a = require('./a');"],
    ['a name after a note to the bundler', "import(/* webpackChunkName: 'x' */ './a');"],
    ['the second import of a line', "import 'node:fs'; import { a } from './a';"],
    ['a form a bundler makes', "import text from './a.ts?raw';"],
  ])('follows %s', (_, line) => {
    const graph = graphOf({ 'src/a.ts': '', 'src/b.ts': line });
    expect(users(graph, 'src/a.ts')).toEqual(['src/b.ts']);
    expect(graph.partial).toBe(false);
  });

  it('leaves out imports of types, over one line or several, and words in a text', () => {
    const graph = graphOf({
      'a.ts': '',
      'b.ts': "import type { A } from './a.ts';",
      'c.ts': "import type {\n} from './a.ts';",
      'd.ts': 'throw new Error("needs a line from \'./a.ts\'");',
      'e.ts': "import type {\n} from './a.ts';\nimport { a } from './a.ts';",
      'f.ts': "import type { A } from './a.ts';\nconst a = await import('./a.ts');",
      'g.ts': "import type {\n} from './a.ts';\nconst a = require('./a.ts');",
      'i.ts': "import type { A } from './b.ts'; import { a } from './a.ts';",
      'j.ts': "export type P = { a: import('./b.ts').T;\n} from './a.ts';",
      'h.ts': "export type A = import('./a.ts').A;\nconst a = await import('./a.ts');",
    });
    expect(users(graph, 'a.ts')).toEqual(['e.ts', 'f.ts', 'g.ts', 'h.ts', 'i.ts', 'j.ts']);
  });

  it('follows names of package.json and tsconfig.json, the nearest first', () => {
    const graph = graphOf({
      'web/package.json':
        '{ "name": "web", "imports": { "#own/*": "./src/*", "#one": "./src/one.ts" } }',
      'web/tsconfig.json':
        '{ // comments and a last comma\n "compilerOptions": { "paths": { "@/*": ["./src/*"], }, "baseUrl": "." } }',
      'web/src/one.ts': '',
      'web/src/two.ts': "import '#own/one.ts';",
      'web/src/three.ts': "import '#one';",
      'web/src/four.ts': "import { one } from '@/one';",
      'web/src/five.ts': "import { one } from 'src/one';",
      // The alias belongs to `web`.
      'other/six.ts': "import { one } from '@/one';",
    });
    expect(users(graph, 'web/src/one.ts')).toEqual([
      'web/src/five.ts',
      'web/src/four.ts',
      'web/src/three.ts',
      'web/src/two.ts',
    ]);
    expect(graph.partial).toBe(true);
  });

  it("follows the project's own packages by name", () => {
    const graph = graphOf({
      'libs/a/package.json':
        '{ "name": "@me/a", "exports": { ".": "./src/main.ts", "./x": "./src/deep.ts" } }',
      'libs/b/package.json': '{ "name": "b", "main": "./dist/index.js" }',
      'libs/a/src/main.ts': '',
      'libs/a/src/deep.ts': '',
      'libs/b/src/index.ts': '',
      'app.ts': "import '@me/a';\nimport '@me/a/x';\nimport 'b';",
    });
    for (const path of ['libs/a/src/main.ts', 'libs/a/src/deep.ts', 'libs/b/src/index.ts']) {
      expect(users(graph, path)).toEqual(['app.ts']);
    }
    expect(graph.partial).toBe(false);
  });

  it('knows packages from outside, and says when a name leads nowhere', () => {
    const named = {
      'package.json':
        '{ "dependencies": { "react": "1" }, "devDependencies": { "@types/x": "1" } }',
    };
    const outside =
      "import 'react/jsx';\nimport 'node:fs';\nimport 'path';\nimport 'x';\nimport 'https://a.invalid/b.js';";
    expect(graphOf({ ...named, 'a.ts': outside }).partial).toBe(false);
    for (const name of ['./gone', '~/a', 'nobody-knows']) {
      expect(graphOf({ ...named, 'a.ts': `import '${name}';` }).partial).toBe(true);
    }
    // What a test cannot find changes nothing.
    expect(graphOf({ 'a.test.ts': "import './gone';" }).partial).toBe(false);
  });

  it('says when a name is computed or was not read', () => {
    for (const line of ['await import(', 'await import(`./${name}`);', 'require(name);']) {
      expect(graphOf({ 'a.ts': line }).partial).toBe(true);
    }
    expect(graphOf({ 'a.ts': 'loader.import(name);' }).partial).toBe(false);
  });

  it('is not stalled by settings that never close a comment or a string', () => {
    const start = performance.now();
    graphOf({ 'package.json': '/*'.repeat(100_000), 'tsconfig.json': `"${'\\"'.repeat(100_000)}` });
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('survives broken settings', () => {
    const deep = `{ "name": "a", "exports": ${'['.repeat(10_000)}${']'.repeat(10_000)} }`;
    expect(graphOf({ 'package.json': deep, 'a.ts': '' }).partial).toBe(false);
    expect(graphOf({ 'package.json': '{', 'tsconfig.json': '[]', 'a.ts': '' }).partial).toBe(false);
  });
});

describe('ImportGraph for Python', () => {
  const files = {
    'server/lib/__init__.py': '',
    'server/lib/errors.py': '',
    'server/lib/clock.py': '',
  };

  it.each([
    ['a module', 'from lib.errors import Oops', ['server/lib/errors.py']],
    [
      'a module by its package',
      'from lib import errors  # why',
      ['server/lib/__init__.py', 'server/lib/errors.py'],
    ],
    ['a plain import', 'import os, lib.errors as e', ['server/lib/errors.py']],
    [
      'names on lines that were not read, as any module of the package',
      'from lib import (',
      ['server/lib/__init__.py', 'server/lib/clock.py', 'server/lib/errors.py'],
    ],
    ['a module from outside', 'from fastapi import FastAPI', []],
  ])('follows %s', (_, line, used) => {
    const graph = graphOf({ ...files, 'server/api/main.py': line });
    expect(
      Object.keys(files)
        .filter((path) => graph.users(path).size > 0)
        .sort(),
    ).toEqual(used);
  });

  it('follows dots from the folder of the file', () => {
    const graph = graphOf({
      ...files,
      'server/lib/a.py': 'from .errors import Oops',
      'server/lib/deep/b.py': 'from ..errors import Oops\nfrom .. import clock',
    });
    expect(users(graph, 'server/lib/errors.py')).toEqual([
      'server/lib/a.py',
      'server/lib/deep/b.py',
    ]);
    expect(users(graph, 'server/lib/clock.py')).toEqual(['server/lib/deep/b.py']);
  });

  it('says when a name of the project leads nowhere', () => {
    for (const line of ['from .gone import X', 'from lib.gone import Y', 'import lib.gone']) {
      expect(graphOf({ ...files, 'server/main.py': line }).partial).toBe(true);
    }
    expect(graphOf({ ...files, 'server/main.py': 'import requests' }).partial).toBe(false);
  });

  it("does not take a name of Python's own library for a file elsewhere", () => {
    const graph = graphOf({
      'app/core/logging.py': '',
      'app/core/tools.py': '',
      'web/m.py': 'import logging\nimport tools',
    });
    expect(users(graph, 'app/core/logging.py')).toEqual([]);
    expect(users(graph, 'app/core/tools.py')).toEqual(['web/m.py']);
    const own = { 'app/__init__.py': '', 'app/logging.py': '', 'app/main.py': 'import logging' };
    expect(users(graphOf(own), 'app/logging.py')).toEqual([]);
    expect(
      users(graphOf({ ...own, 'app/a.py': 'from . import logging' }), 'app/logging.py'),
    ).toEqual(['app/a.py']);
  });

  it('takes the module above the file when two folders have the same name', () => {
    const graph = graphOf({
      'one/lib/a.py': '',
      'two/lib/a.py': '',
      'one/main.py': 'import lib.a',
    });
    expect(users(graph, 'one/lib/a.py')).toEqual(['one/main.py']);
    expect(users(graph, 'two/lib/a.py')).toEqual([]);
  });
});

describe('dependents', () => {
  it('counts files that use it through others once, without itself and without tests', () => {
    const graph = graphOf({
      'a.ts': "import './c';",
      'b.ts': "import './a';",
      'c.ts': "import './b';",
      'd.ts': "import './b';\nimport './a';",
      'a.test.ts': "import './a';",
      'testing/fake.ts': "import '../a';",
    });
    expect(users(graph, 'a.ts')).toEqual(['b.ts', 'd.ts']);
    expect([...graph.dependents('a.ts')].sort()).toEqual(['b.ts', 'c.ts', 'd.ts']);
    expect(graph.dependents('d.ts').size).toBe(0);
  });
});
