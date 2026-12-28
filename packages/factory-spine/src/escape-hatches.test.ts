import { describe, expect, it } from 'vitest';

import { addedLines, escapeHatches } from '#spine/escape-hatches.ts';

const hatches = (path: string, line: string): readonly string[] =>
  escapeHatches({ added: new Map([[path, [line]]]), removed: new Map(), deleted: [] });

describe('escapeHatches', () => {
  it.each([
    ['vite.config.ts', 'x'],
    ['packages/a/vitest.workspace.ts', 'x'],
    ['server/pytest.ini', 'x'],
    ['package.json', '    "test": "true",'],
    ['pyproject.toml', '[tool.pytest.ini_options]'],
    ['pyproject.toml', 'addopts = "--ignore=tests/a.py"'],
    ['package.json', '    "check": "vitest run --exclude a",'],
    ['package.json', '    "exclude": ["a"]'],
  ])('notices settings of the test runner in %s', (path, line) => {
    expect(hatches(path, line)).toEqual(['changed-test-settings']);
    const lines = new Map([[path, [line]]]);
    const taken = escapeHatches({ added: new Map(), removed: lines, deleted: [] });
    expect(taken).toEqual(['changed-test-settings']);
  });

  it('takes a dependency for no test setting', () => {
    for (const name of ['left-pad', 'vitest', 'testcontainers', '@playwright/test'])
      expect(hatches('package.json', `    "${name}": "^1.0.0",`)).toEqual([]);
  });

  it('notices a deleted test of any language', () => {
    for (const path of ['app/src/ThingTest.java', 'MyApp.Tests/ThingTests.cs', 'src/a.test.ts']) {
      const gone = escapeHatches({ added: new Map(), removed: new Map(), deleted: [path] });
      expect(gone).toEqual(['deleted-test']);
    }
  });

  it.each([
    ['a.test.ts', "it.skip('x', f)", 'skipped-test'],
    ['a.test.ts', "describe.only('x', f)", 'skipped-test'],
    ['a.test.ts', "it.concurrent.skip('x', f)", 'skipped-test'],
    ['a.test.ts', "it.skipIf(true)('x', f)", 'skipped-test'],
    ['a.test.ts', "it.fails('x', f)", 'skipped-test'],
    ['test_a.py', '@pytest.mark.skipif(True)', 'skipped-test'],
    ['a.test.ts', "suite.todo('x')", 'skipped-test'],
    ['a.test.ts', "context.fixme('x', f)", 'skipped-test'],
    ['a.test.ts', "test.runIf(false)('x', f)", 'skipped-test'],
    ['a.test.ts', "xit('x', f)", 'skipped-test'],
    ['a.test.ts', "xdescribe ('x', f)", 'skipped-test'],
    ['test_a.py', '@pytest.mark.xfail', 'skipped-test'],
    ['test_a.py', "    pytest.skip('later')", 'skipped-test'],
    ['test_a.py', "@unittest.skip('later')", 'skipped-test'],
    ['a_test.go', '  t.Skip()', 'skipped-test'],
    ['a_test.go', '  t.SkipNow()', 'skipped-test'],
    ['a.rs', '#[ignore]', 'skipped-test'],
    ['A.TSX', "test.skip('x', f)", 'skipped-test'],
    ['a.mts', "it.skip('x', f)", 'skipped-test'],
    ['a.cjs', "it.skip('x', f)", 'skipped-test'],
    ['a.ts', 'x();\0', 'unreadable-code'],
    ['a.test.ts', 'fc.assert(p, { numRuns: 1 })', 'weak-property-run'],
    ['a.test.ts', 'fc.assert(p, { numRuns : 99 })', 'weak-property-run'],
    ['test_a.py', '@settings(max_examples=5)', 'weak-property-run'],
    ['test_a.py', '@settings(max_examples = 99)', 'weak-property-run'],
    ['a.ts', '// eslint-disable-next-line', 'silenced-check'],
    ['a.ts', '// @ts-expect-error', 'silenced-check'],
    ['a.py', 'x = f()  # type: ignore[arg-type]', 'silenced-check'],
    ['a.ts', '// @ts-ignore', 'silenced-check'],
    ['a.ts', '// @ts-nocheck', 'silenced-check'],
    ['a.ts', '/* v8 ignore next */', 'silenced-check'],
    ['a.js', '/* istanbul ignore else */', 'silenced-check'],
    ['a.py', 'x = f()  #noqa: S105', 'silenced-check'],
    ['a.py', 'x = f()  # nosec', 'silenced-check'],
    ['a.py', 'pass  # pragma: no cover', 'silenced-check'],
    ['a.go', 'x() //nolint', 'silenced-check'],
    ['a.rs', '#[allow(dead_code)]', 'silenced-check'],
    ['a.rs', '#![allow(dead_code)]', 'silenced-check'],
    ['a.dfy', 'lemma {:axiom} L()', 'unproved-part'],
    ['a.dfy', '  assume x > 0;', 'unproved-part'],
    ['a.dfy', 'method {:verify  false} M()', 'unproved-part'],
    ['a.dfy', 'method {:extern} M()', 'unproved-part'],
    ['a.lean', '  sorry', 'unproved-part'],
    ['a.lean', 'axiom choice : p', 'unproved-part'],
    ['a.lean', '  native_decide', 'unproved-part'],
    ['a.rs', '#[verifier::external_body]', 'unproved-part'],
    ['a.rs', 'admit ();', 'unproved-part'],
    ['a.rs', 'assume(x > 0);', 'unproved-part'],
  ])('finds in %s: %s', (path, line, name) => {
    expect(hatches(path, line)).toEqual([name]);
  });

  it.each([
    ['docs/a.md', 'Use it.skip here.'],
    ['a.ts', 'items.skip(3); const only = 1; iterator.only;'],
    ['a.test.ts', '{ numRuns: 1000 }'],
    ['test_a.py', 'max_examples=200'],
    ['a.test.ts', '{ numRuns: 100 }'],
    ['test_a.py', 'max_examples=100'],
    ['a.test.ts', "it.each(rows)('x', f)"],
    ['a.ts', 'exit(1); maxit(2)'],
    ['a.ts', 'assume(x)'],
    ['a.rs', 'assumed(x); readmit(y)'],
    ['a.lean', 'theorem axiomatic : p'],
    ['notes.txt', '# noqa'],
    ['a.tsv', 'it.skip'],
    ['a.md', 'x\0'],
  ])('leaves ordinary text in %s alone: %s', (path, line) => {
    expect(hatches(path, line)).toEqual([]);
  });

  it('finds a deleted test, not another deleted file', () => {
    const gone = (path: string): readonly string[] =>
      escapeHatches({ added: new Map(), removed: new Map(), deleted: [path] });
    expect(gone('src/a.test.ts')).toEqual(['deleted-test']);
    expect(gone('tests/unit/helpers.py')).toEqual(['deleted-test']);
    for (const path of ['src/a_test.go', 'src/a-spec.js', 'src/test_a.py', '__tests__/a.js']) {
      expect(gone(path)).toEqual(['deleted-test']);
    }
    for (const path of ['src/a.ts', 'tests/readme.md', 'src/latest/a.ts', 'src/contest.ts']) {
      expect(gone(path)).toEqual([]);
    }
  });

  it('names every hatch once, sorted, whatever file it is in', () => {
    const added = new Map([
      ['b.test.ts', ["it.skip('x')", "it.only('y')", '// eslint-disable-line']],
      ['a.ts', ['fine()', '// @ts-ignore']],
    ]);
    expect(escapeHatches({ added, removed: new Map(), deleted: ['a.test.ts'] })).toEqual([
      'deleted-test',
      'silenced-check',
      'skipped-test',
    ]);
    expect(escapeHatches({ added: new Map(), removed: new Map(), deleted: [] })).toEqual([]);
  });
});

describe('addedLines', () => {
  it('reads a path with a space, which git ends with a tab', () => {
    const diff = '--- /dev/null\n+++ b/src/a b.test.ts\t\n@@ -0,0 +1 @@\n+it.skip(1)\n';
    expect([...addedLines(diff)]).toEqual([['src/a b.test.ts', ['it.skip(1)']]]);
  });

  it('counts lines by hunk, so code that looks like a header stays code', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,2 +1,3 @@ f()',
      '-old',
      '--- gone',
      '+++ b/docs/x.md',
      '+it.skip(1)',
      '+last',
      '\\ No newline at end of file',
      '@@ -9 +10 @@',
      '-a',
      '+b',
      'diff --git a/b.ts b/b.ts',
      '--- /dev/null',
      '+++ b/b.ts',
      '@@ -0,0 +1 @@',
      '+c',
      '',
    ].join('\n');
    expect([...addedLines(diff)]).toEqual([
      ['src/a.ts', ['++ b/docs/x.md', 'it.skip(1)', 'last', 'b']],
      ['b.ts', ['c']],
    ]);
  });
});
