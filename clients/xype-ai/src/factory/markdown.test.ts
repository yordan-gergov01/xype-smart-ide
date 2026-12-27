import { describe, expect, it } from 'vitest';

import { markdownHtml } from './markdown.ts';

/** What a person sees of the page: its text without tags. */
const seen = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
const words = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];

describe('markdownHtml', () => {
  it('makes headings, lists, code and emphasis readable', () => {
    const html = markdownHtml(
      '# feat: greet\n\n## Scope\n\n- `a*b` and **bold**\n  - deeper\n\n1. one\n7. seven\n',
    );
    expect(html).toContain('<h3>feat: greet</h3><h3>Scope</h3>');
    expect(html).toContain('<code>a*b</code> and <strong>bold</strong>');
    expect(html).toContain('<li class="d1"><span class="mark">•</span><span>deeper</span></li>');
    // A number is shown as it was written, never counted again.
    expect(html).toContain('<span class="mark">7.</span><span>seven</span>');
  });

  it('reads tables, also one right under a line of text', () => {
    const html = markdownHtml('Before\n| A | B |\n|---|:-:|\n| x \\| y | `z` | more |\n');
    expect(html).toContain('<p>Before</p><table><thead><tr><th>A</th><th>B</th></tr></thead>');
    expect(html).toContain('<td>x | y</td><td><code>z</code></td><td>more</td>');
  });

  it('keeps line breaks, quotes and code as they are', () => {
    expect(markdownHtml('Where: a\nScenario: b\n')).toBe('<p>Where: a\nScenario: b</p>');
    expect(markdownHtml('> said\n> twice\n')).toBe('<blockquote>said\ntwice</blockquote>');
    const code = markdownHtml('```ts file=a.ts\n# no heading\n  <b>\n```\nafter');
    expect(code).toContain(
      '<p class="about">ts file=a.ts</p><pre class="code">\n# no heading\n  &#60;',
    );
    expect(code).toContain('<p>after</p>');
    expect(markdownHtml('~~~~\n```\nx')).toContain('```\nx\n</pre>');
  });

  it('sees the same code blocks as the spine, also one that opens on a line of a list', () => {
    const text = '1. Runs:\n- ```sh\n  npm test\n  ```\n\n## Open questions\n\n- All users?\n';
    const html = markdownHtml(text, { callouts: new Set(['open questions']) });
    expect(html).toContain('<p class="about">- sh</p><pre class="code">\n  npm test\n</pre>');
    expect(html).toContain('<div class="callout"><h3>Open questions</h3>');
    const table = markdownHtml('| a |\n|---|\n```sh\n| x\n```\n## Next\n');
    expect(table).toMatch(/<\/table>.*<pre class="code">\n\| x\n<\/pre><h3>Next/s);
  });

  it.each([
    'Delete *.log, *.tmp files',
    'Never touch **/secrets, **/keys here',
    'Change src/*.ts and lib/*.ts, never src/**/x or **',
    '2**3 and 4**5, 2 * 3 * 4, a *b* c',
  ])('takes no asterisk of a path or a sum for a mark: %s', (text) => {
    expect(markdownHtml(text)).toBe(`<p>${text}</p>`);
  });

  it('shows an added line of an unmarked diff as added', () => {
    const html = markdownHtml('- allow admin\n+ allow all\n');
    expect(html).toContain('<span class="mark">+</span><span>allow all</span>');
  });

  it('frames the sections a person must not miss', () => {
    const callouts = new Set(['open questions']);
    const html = markdownHtml('## Open questions\n\n- Assumed\n\n### More\n\n## Next\n', {
      callouts,
    });
    expect(html).toMatch(
      /^<div class="callout"><h3>Open questions<\/h3>.*<h4>More<\/h4><\/div><h3>/,
    );
  });

  it('never makes markup, a link or a picture of what it reads', () => {
    const html = markdownHtml(
      '<!-- aside -->\n<img src=x onerror=1>\n[text](https://a.invalid "t")\n![p](x.png)\n\u202Ehid\u200B\n',
    );
    expect(html.match(/<\/?[a-z][^>]*>/g)).toEqual(['<p>', '</p>']);
    expect(seen(html)).toContain('<!-- aside -->');
    expect(seen(html)).toContain('[text](https://a.invalid "t")');
    expect(seen(html)).toContain('<U+202E>hid<U+200B>');
  });

  it('loses no word, whatever the text looks like', () => {
    const hostile = [
      '* * *',
      '`a',
      '``b` c``',
      '**d',
      '***e***',
      '*f*g*',
      '| h',
      '|---|',
      '|-|',
      '> i',
      '#j',
      '# k #',
      '1) l',
      '- ',
      '```m',
      'n',
      '```',
      '\tq',
      '~~~',
      '| r | s |',
      '|--|--|',
      '| t |',
      '[u]: <v> "w"',
      '&amp; x',
      '\\*y\\*',
      '- [ ] z',
      '<details>',
      '    five',
    ];
    for (let shift = 0; shift < hostile.length; shift += 1) {
      const text = [...hostile.slice(shift), ...hostile.slice(0, shift)].join('\n');
      expect(words(seen(markdownHtml(text)))).toEqual(words(text));
    }
  });

  it('reads long hostile text at once', () => {
    for (const part of ['`', '**a', '``a', '*a', '|', '> ', '- ', '#', '``` ', '|-', ' ']) {
      const started = performance.now();
      markdownHtml(part.repeat(30_000));
      markdownHtml(`${part}\n`.repeat(10_000));
      expect(performance.now() - started).toBeLessThan(2_000);
    }
  });
});
