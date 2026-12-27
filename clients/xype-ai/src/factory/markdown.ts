// Agents' and issues' Markdown made readable. It is written here, not by a library, because
// it must never hide or load anything: it makes only headings, lists, tables, quotes and
// code, and whatever else the text holds (HTML, comments, links, images) stays in sight as
// it was written.

import { FENCE_CLOSE, FENCE_OPEN, printable } from 'factory-spine';

import { escapeHtml } from './html.ts';

export interface MarkdownOptions {
  /** A class for a heading that says something by itself, such as how bad a finding is. */
  readonly tone?: (heading: string) => string | undefined;
  /** Sections a person must not miss, by the lower-case name of their `##` heading. */
  readonly callouts?: ReadonlySet<string>;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const RULE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;
const QUOTE = /^ {0,3}>/;
const ITEM = /^([ \t]*)([-*+]|[A-Z]?\d{1,4}[.)])[ \t]+(.*)$/;
/**
 * Code, and bold where the marks can be nothing else: `**` also stands in globs (`**\/keys`)
 * and sums. A single `*` is never read as a mark, since taking it away would change a path.
 */
const INLINE =
  /``(?!`)(?:[^`]|`(?!`))+``(?!`)|(?<!`)`[^`\n]+`(?!`)|(?<![^\s(["'])\*\*(?=[\p{L}\p{N}`"'(])(?:[^*`\n]|`[^`\n]+`)+(?<![\s/])\*\*(?![^\s.,;:!?)\]"'])/gu;

function marked(part: string): string {
  if (part.startsWith('``')) return `<code>${escapeHtml(part.slice(2, -2).trim())}</code>`;
  if (part.startsWith('`')) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
  return `<strong>${inline(part.slice(2, -2))}</strong>`;
}

/** One stretch of text; `text` is already printable. */
function inline(text: string): string {
  let html = '';
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    html += escapeHtml(text.slice(from, match.index)) + marked(match[0]);
    from = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(from));
}

/** The first line break after `<pre>` is dropped by the browser, so one is added. */
export const codeHtml = (text: string): string => `<pre class="code">\n${escapeHtml(text)}\n</pre>`;

/** The cells of a table row; a `\|` belongs to its cell. */
function cells(line: string): readonly string[] {
  const inner = line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'));
}

const isTableRow = (line: string | undefined): line is string => line?.includes('|') === true;

const isDivider = (line: string | undefined): boolean =>
  isTableRow(line) && cells(line).every((cell) => /^:?-+:?$/.test(cell));

/** Reads the lines from top to bottom; each block takes the lines that belong to it. */
class Reader {
  readonly #lines: readonly string[];
  readonly #options: MarkdownOptions;
  #at = 0;
  #inCallout = false;

  constructor(text: string, options: MarkdownOptions) {
    this.#lines = printable(text).split('\n');
    this.#options = options;
  }

  html(): string {
    const blocks: string[] = [];
    while (this.#at < this.#lines.length) blocks.push(this.#block());
    return blocks.join('') + this.#closeCallout();
  }

  get #line(): string {
    return this.#lines[this.#at] ?? '';
  }

  #block(): string {
    const line = this.#line;
    if (line.trim() === '') {
      this.#at += 1;
      return '';
    }
    return (
      this.#fence() ??
      this.#heading() ??
      this.#rule() ??
      this.#quote() ??
      this.#table() ??
      this.#list() ??
      `<p>${inline(this.#paragraph())}</p>`
    );
  }

  #fence(): string | undefined {
    const opening = this.#line;
    const mark = FENCE_OPEN.exec(opening)?.[1];
    if (mark === undefined) return undefined;
    // A list's mark before the fence, and what the fence says about its code.
    const about = opening.replace(mark, '').trim();
    const body: string[] = [];
    this.#at += 1;
    while (this.#at < this.#lines.length) {
      const line = this.#line;
      this.#at += 1;
      if (FENCE_CLOSE.exec(line)?.[1]?.startsWith(mark) === true) break;
      body.push(line);
    }
    const words = about === '' ? '' : `<p class="about">${escapeHtml(about)}</p>`;
    return words + codeHtml(body.join('\n'));
  }

  #heading(): string | undefined {
    const [, marks, words = ''] = HEADING.exec(this.#line) ?? [];
    if (marks === undefined) return undefined;
    this.#at += 1;
    // The page's own title and the document's name are the two levels above.
    const level = String(Math.min(Math.max(marks.length, 2) + 1, 6));
    const tone = this.#options.tone?.(words);
    const kind = tone === undefined ? '' : ` class="${tone}"`;
    const html = `<h${level}${kind}>${inline(words)}</h${level}>`;
    return marks.length > 2 ? html : this.#closeCallout() + this.#openCallout(words) + html;
  }

  #openCallout(heading: string): string {
    if (this.#options.callouts?.has(heading.trim().toLowerCase()) !== true) return '';
    this.#inCallout = true;
    return '<div class="callout">';
  }

  #closeCallout(): string {
    const open = this.#inCallout;
    this.#inCallout = false;
    return open ? '</div>' : '';
  }

  #rule(): string | undefined {
    if (!RULE.test(this.#line)) return undefined;
    this.#at += 1;
    return '<hr>';
  }

  #quote(): string | undefined {
    if (!QUOTE.test(this.#line)) return undefined;
    const lines: string[] = [];
    for (; QUOTE.test(this.#line); this.#at += 1) lines.push(this.#line.replace(/^ {0,3}> ?/, ''));
    return `<blockquote>${inline(lines.join('\n'))}</blockquote>`;
  }

  #table(): string | undefined {
    if (!isTableRow(this.#line) || !isDivider(this.#lines[this.#at + 1])) return undefined;
    const row = (line: string, tag: 'td' | 'th'): string =>
      `<tr>${cells(line)
        .map((cell) => `<${tag}>${inline(cell)}</${tag}>`)
        .join('')}</tr>`;
    const head = row(this.#line, 'th');
    let body = '';
    const goesOn = (): boolean =>
      isTableRow(this.#line) && !FENCE_OPEN.test(this.#line) && !HEADING.test(this.#line);
    for (this.#at += 2; goesOn(); this.#at += 1) body += row(this.#line, 'td');
    return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  /** Numbers and `+` stand as written; `-` and `*` say nothing but "an item". */
  #list(): string | undefined {
    if (this.#item() === null) return undefined;
    let items = '';
    for (let item = this.#item(); item !== null; item = this.#item()) {
      const [, indent = '', mark = '', first = ''] = item;
      this.#at += 1;
      const text = [first, ...this.#continued()].join('\n');
      const depth = String(Math.min(Math.floor(indent.replaceAll('\t', '    ').length / 2), 3));
      const sign = mark === '-' || mark === '*' ? '•' : escapeHtml(mark);
      items += `<li class="d${depth}"><span class="mark">${sign}</span><span>${inline(text)}</span></li>`;
    }
    return `<ul>${items}</ul>`;
  }

  /** An item that opens a code block is that block's first line. */
  #item(): RegExpExecArray | null {
    return FENCE_OPEN.test(this.#line) ? null : ITEM.exec(this.#line);
  }

  /** The lines that go on with a paragraph or an item, up to the next block. */
  *#continued(): Generator<string> {
    while (this.#line.trim() !== '' && !this.#startsBlock()) {
      yield this.#line.trim();
      this.#at += 1;
    }
  }

  #startsBlock(): boolean {
    const starts = [FENCE_OPEN, HEADING, RULE, QUOTE, ITEM].some((mark) => mark.test(this.#line));
    return starts || (isTableRow(this.#line) && isDivider(this.#lines[this.#at + 1]));
  }

  #paragraph(): string {
    const first = this.#line;
    this.#at += 1;
    return [first, ...this.#continued()].join('\n');
  }
}

export function markdownHtml(text: string, options: MarkdownOptions = {}): string {
  return new Reader(text, options).html();
}
