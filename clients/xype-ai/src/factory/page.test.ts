import { describe, expect, it } from 'vitest';

import { jobPage } from './page.ts';
import { sampleDetails, sampleJob } from './testing/sample.ts';

const spec = sampleJob(
  { stage: 'spec-approval', status: 'waiting-human' },
  { canSendSpecBack: true },
);
const page = (details = sampleDetails(spec), hasChanges = false): string =>
  jobPage({ nonce: 'abc', details, hasChanges });

describe('jobPage', () => {
  it('shows text from outside as text, hidden characters as codes', () => {
    const text = '<img src=x onerror=1>\n[a](https://a.invalid)\u202E\n';
    const html = page(
      sampleDetails(
        { ...spec, title: '<script>1</script>' },
        { documents: [{ name: 'spec.md', title: 'Spec', text }] },
      ),
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>1');
    expect(html).not.toContain('<a ');
    expect(html).not.toContain('\u202E');
    expect(html).toContain('&#60;U+202E&#62;');
  });

  it('loads nothing and runs only its own script', () => {
    expect(page()).toContain(
      `content="default-src 'none'; style-src 'nonce-abc'; script-src 'nonce-abc'"`,
    );
    expect(page()).not.toMatch(/ on\w+=|style=|https?:/);
  });

  it('keeps every line of a document, whatever its Markdown', () => {
    const text = ['# feat: greet', '', '```ts', '# not a heading', '```', '<!-- hidden -->', 'end'];
    const html = page(
      sampleDetails(spec, {
        documents: [{ name: 'spec.md', title: 'Spec', text: `${text.join('\n')}\n` }],
      }),
    );
    const pre = /<pre>([\s\S]*)<\/pre>/.exec(html)?.[1] ?? '';
    const back = pre
      .replace(/<\/?span[^>]*>/g, '')
      .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
    expect(back).toBe(`${text.join('\n')}\n`);
    expect(pre).toContain('<span class="code"># not a heading');
    expect(pre).toContain('<span class="heading"># feat: greet');
  });

  it('opens the document the next step is about', () => {
    const documents = [
      { name: 'last-problem.md', title: 'Last problem', text: 'x' },
      { name: 'spec.md', title: 'Spec', text: 'y' },
    ];
    expect(page(sampleDetails(spec, { documents }))).toContain('data-name="spec.md" open');
    const stuck = sampleJob({ stage: 'build', status: 'needs-human' });
    expect(page(sampleDetails(stuck, { documents }))).toContain('data-name="last-problem.md" open');
  });

  it('has a button per action, the next step marked, and a field when words are sent', () => {
    const html = page(sampleDetails(spec), true);
    expect(html).toContain('<button data-action="approve" class="main">Approve spec</button>');
    expect(html).toContain('<textarea id="text"');
    expect(html).toContain('data-action="changes"');
    const asked = sampleJob({ status: 'needs-human' }, { needsAnswers: true });
    expect(page(sampleDetails(asked))).toContain('data-action="answer" class="main"');
    const running = page(sampleDetails({ ...spec, running: true }));
    expect(running).not.toContain('<button');
    expect(running).toContain('runs in the terminal');
  });

  it('says what holds a job, its risk and what it cost', () => {
    const held = sampleJob({ stage: 'risk', ruleBand: 'medium' }, { held: 'git/hooks' });
    const html = page(sampleDetails(held, { cost: { runs: 3, estimatedUsd: 1.234 } }));
    expect(html).toContain('git/hooks');
    expect(html).toContain('issue-5/integrity-hold.txt');
    expect(html).toContain('medium risk');
    expect(html).toContain('estimated cost $1.23 in 3 runs');
  });
});
