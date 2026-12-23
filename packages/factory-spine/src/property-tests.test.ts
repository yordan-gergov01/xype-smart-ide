import { describe, expect, it } from 'vitest';

import { clashes, propertyTests } from '#spine/property-tests.ts';

const block = (path: string, body = 'x();'): string => `\`\`\`ts file=${path}\n${body}\n\`\`\`\n`;

describe('propertyTests', () => {
  it('reads each block with its path', () => {
    const text = `Two files.\n\n${block('src/a.property.test.ts', 'a();\n\nb();')}\n${block('tests/test_property_b.py')}`;
    expect(propertyTests(text)).toEqual([
      { path: 'src/a.property.test.ts', text: 'a();\n\nb();\n' },
      { path: 'tests/test_property_b.py', text: 'x();\n' },
    ]);
  });

  it('accepts none with a reason only', () => {
    expect(propertyTests('None: the project has no library.')).toEqual([]);
    expect(() => propertyTests('None')).toThrow('gives no reason');
    expect(() => propertyTests('```ts\nx();\n```')).toThrow('without file=');
  });

  it('refuses a block it cannot read next to one it can', () => {
    const odd = '```ts title=b file=b.property.ts\nx();\n```\n';
    expect(() => propertyTests(block('a.property.ts') + odd)).toThrow('without file=');
    const inList = '- ```ts file=b.property.ts\n  x();\n  ```\n';
    expect(() => propertyTests(block('a.property.ts') + inList)).toThrow('without file=');
  });

  it.each([
    '../property.test.ts',
    '/tmp/property.test.ts',
    'C:/property.test.ts',
    'src\\property.test.ts',
    '.github/workflows/property.yml',
    'src/.git/property.ts',
    'src//property.ts',
    'src./property.ts',
  ])('refuses the path %s', (path) => {
    expect(() => propertyTests(block(path))).toThrow('outside the project');
  });

  it('refuses another name, a repeated file, an open fence and too many files', () => {
    expect(() => propertyTests(block('src/a.test.ts'))).toThrow('lacks "property"');
    const twice = block('src/a.property.ts') + block('src/A.property.ts');
    expect(() => propertyTests(twice)).toThrow('twice');
    expect(() => propertyTests('```ts file=a.property.ts\nx();\n')).toThrow('closing fence');
    const many = Array.from({ length: 11 }, (_, i) => block(`p${String(i)}.property.ts`)).join('');
    expect(() => propertyTests(many)).toThrow('more than 10');
  });
});

describe('clashes', () => {
  const project = ['src/a.ts', 'src/Thing.property.test.ts', 'lib'];

  it.each([
    'src/thing.property.test.ts',
    'src/Thing.property.test.ts',
    'Src/new.property.ts',
    'lib/new.property.ts',
    'src/a.ts/new.property.ts',
  ])('finds that %s is taken', (path) => {
    expect(clashes(path, project)).toBe(true);
  });

  it.each(['src/new.property.ts', 'tests/new.property.ts'])('lets %s through', (path) => {
    expect(clashes(path, project)).toBe(false);
  });
});
