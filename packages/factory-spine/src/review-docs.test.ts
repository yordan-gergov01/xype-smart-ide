import { agentPrompt, REVIEW_LENSES } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { checkAnswers, checkReview, type Finding, untestable } from '#spine/review-docs.ts';
import { specItems } from '#spine/stage-docs.ts';
import { SAMPLE_CHANGES, SAMPLE_PASS, SAMPLE_SPEC } from '#spine/testing/fake-agents.ts';

const review = (text: string) => ({
  text,
  word: text.startsWith('VERDICT: PASS') ? 'PASS' : 'CHANGES',
});
const code = (text: string) => checkReview('code', review(text), []);
const tests = (text: string) => checkReview('tests', review(text), ['C1', 'P1']);
const finding = (head: string, body = 'Scenario: a breaks b.'): string =>
  `VERDICT: CHANGES\n\n## Findings\n\n### ${head}\n\n${body}\n`;

const [one] = code(SAMPLE_CHANGES);
const two = { ...one, lens: 'security', id: 'F2' } as Finding;
const open = [one as Finding, two];

describe('checkReview', () => {
  it('reads findings in the forms agents write them', () => {
    expect(code(SAMPLE_PASS)).toEqual([]);
    expect(code(SAMPLE_CHANGES)).toEqual([
      {
        lens: 'code',
        id: 'F1',
        severity: 'major',
        title: 'sample finding',
        body: 'Scenario: with a, when b, c breaks.',
      },
    ]);
    expect(code(finding('F2 [Blocker] - x', '- **Scenario:** a breaks b'))[0]).toMatchObject({
      id: 'F2',
      severity: 'blocker',
      title: 'x',
    });
  });

  it('refuses a verdict that does not fit the findings', () => {
    expect(() => code(SAMPLE_CHANGES.replace('CHANGES', 'PASS'))).toThrow('does not fit');
    expect(() => code(SAMPLE_PASS.replace('PASS', 'CHANGES'))).toThrow('does not fit');
    expect(() => code(finding('F1 (minor): x'))).toThrow('does not fit');
    expect(code(finding('F1 (minor): x').replace('CHANGES', 'PASS'))).toHaveLength(1);
  });

  it('refuses a finding without a severity, a scenario or its own number', () => {
    expect(() => code(finding('Something is off'))).toThrow('### F1 (blocker|major|minor)');
    expect(() => code(finding('F1 (major): x', 'It is ugly.'))).toThrow('Scenario:');
    const twice = `${finding('F1 (major): x')}\n### F1 (major): y\n\nScenario: c breaks d.\n`;
    expect(() => code(twice)).toThrow('twice');
    expect(() => code('VERDICT: PASS\n\n## Findings\n\nAll good.\n')).toThrow('nor "None"');
    expect(() => code('VERDICT: PASS\n')).toThrow('## Findings');
  });

  it('reads the marks agents put around headings and labels', () => {
    const forms = [
      finding('**F1 (major): `save()` loses it**', '**Scenario:** `../x` escapes'),
      finding('F1 [major] — x', '*Scenario:*\n\n- при празно име се чупи'),
      finding('`F1`: Major: x', '- __Scenario__ - when a, b'),
    ];
    for (const text of forms) expect(code(text)[0]).toMatchObject({ id: 'F1', severity: 'major' });
    expect(code(forms[0] ?? '')[0]?.title).toBe('`save()` loses it');
    for (const none of ['_None_', 'No findings.', '- None']) {
      expect(code(`VERDICT: PASS\n\n## Findings\n\n${none}\n`)).toEqual([]);
    }
  });

  it('never loses a finding behind quoted code', () => {
    const second = '### F2 (blocker): y\n\nScenario: c breaks d.\n';
    // Code that is only a span does not open a block.
    expect(code(`${finding('F1 (major): x')}\n\`\`\`foo()\`\`\`\n\n${second}`)).toHaveLength(2);
    // The quoted code holds a fence of its own, which turns the rest inside out.
    const inside = `${finding('F1 (major): x')}\n\`\`\`\n\`\`\`\n\`\`\`\n\n${second}`;
    expect(() => code(inside)).toThrow(/code block/);
    expect(() => code(`${inside}\n\`\`\`\n`)).toThrow(/code block/);
    const quoted = `${finding('F1 (major): x')}\n~~~~\n\`\`\`\nx\n~~~~\n\n${second}`;
    expect(code(quoted)).toHaveLength(2);
    expect(code(`${finding('F1 (major): x')}\n  ${second}`)).toHaveLength(2);
  });

  it('wants every criterion and property covered or missing with a finding', () => {
    expect(tests(SAMPLE_PASS)).toEqual([]);
    expect(() => tests(SAMPLE_PASS.replace(/- C1.*\n/, ''))).toThrow('about C1');
    const missing = SAMPLE_PASS.replace(/- P1.*/, '- P1: MISSING');
    expect(() => tests(missing)).toThrow('MISSING test without');
    expect(tests(SAMPLE_CHANGES.replace(/- P1.*/, '- P1: MISSING'))).toHaveLength(1);
  });

  it.each([
    '- P1 (refuses an empty name): MISSING',
    '- P1: no test, MISSING',
    '- P1: not covered',
    '- P1: none',
    '- P1: MISSING\n- P1: `a.test.ts`',
    '| P1 | MISSING |',
  ])('takes %j for a missing test', (line) => {
    expect(() => tests(SAMPLE_PASS.replace(/- P1.*/, line))).toThrow('MISSING test without');
  });

  it.each([
    '- **P1**: `missing-input.test.ts`',
    '- `P1` - a.test.ts, "says none is missing"',
    '1. P1: a.test.ts',
    '| P1 | a.test.ts |',
    '- C1, P1: a.test.ts',
  ])('takes %j for a test', (line) => {
    expect(tests(SAMPLE_PASS.replace(/- P1.*/, line))).toEqual([]);
  });
});

describe('what no test can show', () => {
  const review = (line: string) => ({
    text: `VERDICT: PASS\n\n## Coverage\n\n${line}\n- P1: \`a.test.ts\`\n\n## Findings\n\nNone\n`,
    word: 'PASS',
  });

  it('needs a reason and no finding', () => {
    const line = '- **C1**: `UNTESTABLE`, only a person can judge it';
    expect(checkReview('tests', review(line), ['C1', 'P1'])).toEqual([]);
    expect(untestable(`${line}\n- P1: a.test.ts, "UNTESTABLE input"`)).toEqual(['C1']);
    expect(() => checkReview('tests', review('- C1: untestable'), ['C1', 'P1'])).toThrow('reason');
  });
});

describe('specItems', () => {
  it('names the criteria and properties by their numbers', () => {
    expect(specItems(SAMPLE_SPEC)).toEqual(['C1', 'P1']);
    // Approved before the spec had this section.
    const older = SAMPLE_SPEC.replace('## Interfaces', '## Property tests');
    expect(specItems(older)).toEqual(['C1', 'P1']);
    const more = SAMPLE_SPEC.replace(
      '1. Given a',
      '1. Given a\n   1. a detail\n**2)** Given 7 x',
    ).replace(/P1\. .*/, 'None: no input.');
    expect(specItems(more)).toEqual(['C1', 'C2']);
    const again = SAMPLE_SPEC.replace('1. Given a', '1. Given a\n1. Given x');
    expect(() => specItems(again)).toThrow('twice');
  });
});

describe('checkAnswers', () => {
  const answers = (word: string, ...heads: string[]) => ({
    word,
    text: `VERDICT: ${word}\n\n## Answers\n\n${heads.map((h) => `### ${h}\n\nBecause.\n`).join('\n')}`,
  });

  it('gives the refuted findings', () => {
    const mixed = answers('CHANGES', 'code F1: stands', 'Security F2 - refuted');
    expect(checkAnswers(mixed, open)).toEqual([two]);
    expect(checkAnswers(answers('PASS', 'code F1: refuted', 'security F2: refuted'), open)).toEqual(
      open,
    );
  });

  it('refuses a missing, repeated or unclear answer and a verdict that does not fit', () => {
    expect(() => checkAnswers(answers('PASS', 'code F1: refuted'), open)).toThrow('security F2');
    const twice = answers('CHANGES', 'code F1: stands', 'code F1: refuted');
    expect(() => checkAnswers(twice, open)).toThrow('twice');
    expect(() => checkAnswers(answers('PASS', 'code F1: maybe'), open)).toThrow('stands|refuted');
    const wrong = answers('PASS', 'code F1: stands', 'security F2: refuted');
    expect(() => checkAnswers(wrong, open)).toThrow('does not fit');
    const bare = {
      word: 'CHANGES',
      text: 'VERDICT: CHANGES\n\n## Answers\n\n### code F1: stands\n',
    };
    expect(() => checkAnswers(bare, open)).toThrow('without a reason');
    const extra = answers('PASS', 'code F1: refuted', 'security F2: refuted', 'code F3: stands');
    expect(() => checkAnswers(extra, open)).toThrow('code F3, which no review has');
  });

  it('reads the headings refuters write and ignores an answer to a minor', () => {
    const minor = { ...one, id: 'F9', severity: 'minor' } as Finding;
    const heads = [
      '**code F1 (major)**: refuted',
      '`reviewer-security` F2 — stands',
      'code F9: stands',
    ];
    expect(checkAnswers(answers('CHANGES', ...heads), [...open, minor])).toEqual([one]);
  });
});

describe('the examples in the prompts', () => {
  const example = (agent: Parameters<typeof agentPrompt>[0]): string =>
    /```markdown\n([\s\S]*?)\n```\n/.exec(agentPrompt(agent))?.[1] ?? '';

  it('pass the checks the spine makes', () => {
    for (const lens of REVIEW_LENSES) {
      const [found] = checkReview(lens, review(example(`reviewer-${lens}`)), ['C1', 'P1']);
      expect(found).toMatchObject({ id: 'F1', severity: 'major' });
    }
    expect(checkAnswers(review(example('refuter')), open)).toEqual([two]);
    expect(example('risk-assessor')).toMatch(/^BAND: medium\n\n## Reasons\n/);
  });
});
