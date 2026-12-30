import { describe, expect, it } from 'vitest';

import { jobPage } from './page.ts';
import { sampleDetails, sampleJob } from './testing/sample.ts';

const spec = sampleJob(
  { stage: 'spec-approval', status: 'waiting-human' },
  { canSendSpecBack: true },
);
const page = (details = sampleDetails(spec), hasChanges = false): string =>
  jobPage({ nonce: 'abc', details, hasChanges, activity: [] });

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

  it('keeps the original of a document line by line, one click away', () => {
    const text = '# feat: greet\n\n```ts\n# not a heading\n```\n<!-- hidden -->\nend\n';
    const documents = [{ name: 'spec.md', title: 'Spec', text }];
    const html = page(sampleDetails(spec, { documents }));
    const original = /<pre class="original" hidden>\n([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? '';
    const back = original.replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCharCode(Number(code)),
    );
    expect(`${back}\n`).toBe(text);
    expect(html).toContain('data-original aria-pressed="false">Show original</button>');
  });

  it('opens the document the next step is about, and lists the others', () => {
    const documents = [
      { name: 'last-problem.md', title: 'Last problem', text: 'x' },
      { name: 'spec.md', title: 'Spec', text: 'y' },
    ];
    const open = (html: string): string[] =>
      [...html.matchAll(/<section data-name="([^"]*)"[^>]*"(?: hidden)?>/g)]
        .filter(([tag]) => !tag.endsWith(' hidden>'))
        .map(([, name = '']) => name);
    const waiting = page(sampleDetails(spec, { documents }));
    expect(open(waiting)).toEqual(['spec.md']);
    expect(waiting).toContain('data-show="spec.md" aria-current="true"');
    expect(waiting).toContain('<small class="wait">Waits for you</small>');
    expect(waiting).toContain('data-show="last-problem.md"><span>');
    const stuck = sampleJob({ stage: 'build', status: 'needs-human' });
    expect(open(page(sampleDetails(stuck, { documents })))).toEqual(['last-problem.md']);
  });

  it('has a button per action, the next step marked, and a field when words are sent', () => {
    const html = page(sampleDetails(spec), true);
    expect(html).toContain('<button data-action="approve" class="main">Approve spec</button>');
    expect(html).toContain('<textarea id="text"');
    expect(html).toContain('data-action="changes"');
    const asked = sampleJob({ status: 'needs-human' }, { needsAnswers: true });
    expect(page(sampleDetails(asked))).toContain('data-action="answer" class="main"');
    const running = page(sampleDetails({ ...spec, running: true }));
    expect(running).not.toContain('data-action');
    expect(running).toContain('started in another window or a terminal');
  });

  it('shows what a run does, as text, and a way to stop it only here', () => {
    const activity = [
      { at: '2026-12-30T10:00:00.000Z', kind: 'now', text: 'builder works (opus)' },
      { at: '2026-12-30T10:00:00.500Z', kind: 'step', text: 'the box is made' },
      { at: '2026-12-30T10:00:01.000Z', kind: 'tool', text: 'edits <b>src</b>/a.ts' },
    ] as const;
    const details = sampleDetails(sampleJob({ stage: 'build' }, { running: true }));
    const html = jobPage({ nonce: 'abc', details, hasChanges: false, canStop: true, activity });
    expect(html).toContain(
      '<details class="activity" open><summary>Now: builder works (opus), since ',
    );
    expect(html).toContain('edits &#60;b&#62;src');
    expect(html).toContain('data-action="stop"');
    const rest = sampleDetails(sampleJob({ stage: 'build' }));
    const after = jobPage({ nonce: 'abc', details: rest, hasChanges: false, activity });
    expect(after).toContain('<details class="activity"><summary>What the last run did');
    expect(page(rest)).not.toContain('class="activity"');
    const unread = jobPage({ nonce: 'abc', details, hasChanges: false, activity: undefined });
    expect(unread).toContain('could not be read just now');
  });

  it('says who holds the job when no program of another window does', () => {
    const heldBy = (pid: number, elsewhere: boolean): string =>
      page(
        sampleDetails(
          sampleJob({}, { running: true, holder: { pid, since: undefined, elsewhere } }),
        ),
      );
    expect(heldBy(process.pid, true)).toContain('in WSL, a container or on another computer');
    expect(heldBy(process.pid, false)).toContain('A decision is being carried out');
    expect(heldBy(0, false)).toContain('another window or a terminal (process 0)');
  });

  it('offers to recover a run that was cut off', () => {
    const html = page(sampleDetails(sampleJob({ stage: 'build' }, { cutOff: true })));
    expect(html).toContain('data-action="recover" class="main"');
    expect(html).toContain('was cut off');
    const both = sampleJob({ stage: 'build' }, { cutOff: true, held: 'git/hooks' });
    expect(page(sampleDetails(both))).not.toContain('integrity-hold.txt');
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
