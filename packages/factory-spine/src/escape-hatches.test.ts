import { describe, expect, it } from 'vitest';

import { addedLines, escapeHatches } from '#spine/escape-hatches.ts';

const hatches = (path: string, line: string): readonly string[] =>
  escapeHatches(new Map([[path, [line]]]), []);

describe('escapeHatches', () => {
  it.each([
    ['a.test.ts', "it.skip('x', f)", 'skipped-test'],
    ['a.test.ts', "describe.only('x', f)", 'skipped-test'],
    ['a.test.ts', "it.concurrent.skip('x', f)", 'skipped-test'],
    ['a.test.ts', "it.skipIf(true)('x', f)", 'skipped-test'],
    ['a.test.ts', "it.fails('x', f)", 'skipped-test'],
    ['test_a.py', '@pytest.mark.skipif(True)', 'skipped-test'],
    ['a.rs', '#[ignore]', 'skipped-test'],
    ['a.ts', 'x();\0', 'unreadable-code'],
    ['a.test.ts', 'fc.assert(p, { numRuns: 1 })', 'weak-property-run'],
    ['test_a.py', '@settings(max_examples=5)', 'weak-property-run'],
    ['a.ts', '// eslint-disable-next-line', 'silenced-check'],
    ['a.ts', '// @ts-expect-error', 'silenced-check'],
    ['a.py', 'x = f()  # type: ignore[arg-type]', 'silenced-check'],
    ['a.py', 'pass  # pragma: no cover', 'silenced-check'],
    ['a.dfy', 'lemma {:axiom} L()', 'unproved-part'],
    ['a.lean', '  sorry', 'unproved-part'],
    ['a.rs', 'assume(x > 0);', 'unproved-part'],
  ])('finds in %s: %s', (path, line, name) => {
    expect(hatches(path, line)).toEqual([name]);
  });

  it.each([
    ['docs/a.md', 'Use it.skip here.'],
    ['a.ts', 'items.skip(3); const only = 1; iterator.only;'],
    ['a.test.ts', '{ numRuns: 1000 }'],
    ['test_a.py', 'max_examples=200'],
    ['a.ts', 'assume(x)'],
  ])('leaves ordinary text in %s alone: %s', (path, line) => {
    expect(hatches(path, line)).toEqual([]);
  });

  it('finds a deleted test, not another deleted file', () => {
    const gone = (path: string): readonly string[] => escapeHatches(new Map(), [path]);
    expect(gone('src/a.test.ts')).toEqual(['deleted-test']);
    expect(gone('tests/unit/helpers.py')).toEqual(['deleted-test']);
    expect(gone('src/a.ts')).toEqual([]);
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
