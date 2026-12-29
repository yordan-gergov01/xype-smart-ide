import { describe, expect, it } from 'vitest';
import { JOBS } from 'xype-config';

import type { ProjectCode } from '#spine/import-graph.ts';
import { reachBand, reachLine, reachOf, readFirst } from '#spine/reach.ts';

const RULES = [
  { name: 'auth', band: 'high', paths: ['src/auth/**'] },
  { name: 'deps', band: 'medium', paths: ['package.json'] },
] as const;

/** A project where `count` files use `src/shared.ts`, and one of them is used by `src/end.ts`. */
function code(count: number, more: Readonly<Record<string, readonly string[]>> = {}): ProjectCode {
  const using = Array.from({ length: count }, (_, i) => `src/user-${String(i)}.ts`);
  const imports = new Map<string, readonly string[]>([
    ...using.map((path) => [path, ["import './shared';"]] as const),
    ['src/end.ts', ["import './user-0';"]],
    ...Object.entries(more),
  ]);
  const plain = [
    'src/shared.ts',
    'src/auth/login.ts',
    'src/alone.ts',
    'package.json',
    'db.sql',
    'main.go',
  ];
  return { paths: [...plain, ...imports.keys()], imports, settings: new Map() };
}

const reach = (
  paths: readonly string[],
  known: ProjectCode | undefined,
  removed: Readonly<Record<string, readonly string[]>> = {},
) => reachOf({ paths, removed: new Map(Object.entries(removed)), rules: RULES }, known);

describe('reachBand', () => {
  it('asks for medium from the count on, and never for high', () => {
    expect(reachBand(reach(['src/shared.ts'], code(JOBS.wideUse - 1)))).toBe('low');
    expect(reachBand(reach(['src/shared.ts'], code(JOBS.wideUse)))).toBe('medium');
    expect(reachBand(reach(['src/alone.ts', 'src/shared.ts'], code(90)))).toBe('medium');
    // The rules of a path are counted elsewhere.
    expect(reachBand(reach(['src/auth/login.ts'], code(1)))).toBe('low');
  });

  it('does not count files that use it only through others', () => {
    const chain = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [
        `src/c-${String(i)}.ts`,
        [i === 0 ? "import './shared';" : `import './c-${String(i - 1)}';`],
      ]),
    );
    const found = reach(['src/shared.ts'], code(1, chain));
    expect(found.files[0]).toMatchObject({ users: 2, dependents: 32 });
    expect(reachBand(found)).toBe('low');
  });

  it('leaves the band alone when nothing is known', () => {
    const found = reach(['src/shared.ts', 'README.md'], undefined);
    expect(reachBand(found)).toBe('low');
    expect(found.unknown).toEqual(['src/shared.ts']);
    expect(reachLine(found)).toBe('unknown, the imports of the project could not be read');
    expect(readFirst(found)).toBe(
      'No changed file has a rule of its own.\n\n' +
        'Who uses the changed files is unknown, the imports of the project could not be read.\n',
    );
  });
});

describe('what is unknown', () => {
  it('is what imports cannot show, not prose, tests or new code', () => {
    const paths = [
      ...['db.sql', 'main.go', 'package.json', 'new.sql', 'styles.css'],
      ...['README.md', 'docs/LICENSE', 'logo.png', 'src/new.ts', 'src/a.test.ts', 'tests/run.go'],
      ...['src/shared.ts', 'src/alone.ts'],
    ];
    expect(reach(paths, code(1)).unknown).toEqual([
      'db.sql',
      'main.go',
      'package.json',
      'new.sql',
      'styles.css',
    ]);
  });

  it('is said in one line without a path', () => {
    expect(reachLine(reach(['src/shared.ts', 'db.sql'], code(4)))).toBe(
      'the most used changed file is used by 4 other files; unknown for 1 of 2 changed files',
    );
    const partial = code(4, { 'src/x.ts': ["import '~/gone';"] });
    expect(reachLine(reach(['src/shared.ts'], partial))).toBe(
      'the most used changed file is used by at least 4 other files',
    );
    expect(readFirst(reach(['src/shared.ts'], partial))).toContain('may be too low');
  });
});

describe('readFirst', () => {
  it('lists rules first, then use, and says why', () => {
    const paths = [
      'src/alone.ts',
      'src/user-0.ts',
      'src/shared.ts',
      'package.json',
      'src/auth/login.ts',
    ];
    const removed = {
      'src/shared.ts': ['  const a = 1;', 'export function shared() {'],
      'src/user-0.ts': ['  return exported;'],
      'src/alone.ts': ['export const alone = 1;'],
    };
    expect(readFirst(reach(paths, code(3), removed))).toBe(
      [
        '- src/auth/login.ts: high by the rules auth',
        '- package.json: medium by the rules deps',
        '- src/shared.ts: used by 3 files, 4 with those through others; what it offers them changed',
        '- src/user-0.ts: used by 1 file',
        '',
        'Who uses these files does not show in imports:',
        '- package.json',
        '',
      ].join('\n'),
    );
  });

  it('notices a changed offer in Python, a deleted file included', () => {
    const python = (line: string) => {
      const known = {
        paths: ['a.py', 'b.py'],
        imports: new Map([['b.py', ['import a']]]),
        settings: new Map(),
      };
      return reachOf({ paths: ['a.py'], removed: new Map([['a.py', [line]]]), rules: [] }, known)
        .files[0]?.offerChanged;
    };
    expect(['def run(a):', 'async def run():', 'class Run:', 'LIMIT = 3'].map(python)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(['def _own():', '    def inner(self):', 'limit = 3'].map(python)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('says so when nothing stands out', () => {
    expect(readFirst(reach(['src/alone.ts'], code(1)))).toBe(
      'No changed file has a rule of its own or is imported by another file.\n',
    );
  });

  it('is short, and a file name cannot add a line', () => {
    const many = Array.from({ length: 14 }, (_, i) => `src/auth/${String(i)}.ts`);
    const sql = Array.from({ length: 12 }, (_, i) => `${String(i)}.sql`);
    const text = readFirst(reach([...many, ...sql, 'src/auth/a\n- b.ts'], code(1)));
    expect(text).toContain('- and 5 more\n');
    expect(text).toContain('- and 2 more\n');
    expect(text.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(22);
    expect(readFirst(reach(['src/auth/a\n- b.ts'], code(1)))).toContain(
      '- src/auth/a?- b.ts: high',
    );
  });
});
