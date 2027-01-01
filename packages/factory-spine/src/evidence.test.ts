import { describe, expect, it } from 'vitest';

import { DocumentRefusedError } from '#spine/errors.ts';
import { evidenceBody, type Evidence } from '#spine/evidence.ts';
import { newJob } from '#spine/job.ts';
import { leaksIn, leaksOf } from '#spine/leaks.ts';
import { hideFolders, hideJira, pullTitle, quoted } from '#spine/public-text.ts';
import { T0 } from '#spine/testing/apply.ts';
import { SAMPLE_SPEC } from '#spine/testing/fake-agents.ts';

const sample = (change: Partial<Evidence> = {}): Evidence => ({
  job: { ...newJob(5, T0), reviewRound: 1, ruleBand: 'low', riskBand: 'low' },
  baseSha: 'b'.repeat(40),
  head: 'a'.repeat(40),
  published: 'c'.repeat(40),
  spec: SAMPLE_SPEC,
  specDigest: 'd'.repeat(64),
  items: ['C1', 'P1'],
  testFiles: [],
  noTests: '',
  lenses: ['code', 'tests'],
  findings: [],
  coverage: '- C1: `src/a.test.ts`',
  contested: '',
  readFirst: 'No changed file is used by another.',
  ruleReasons: 'BAND: low',
  assessed: 'low',
  riskReasons: '- sample',
  deepChecks: 'low-band',
  diffCut: false,
  ...change,
});

/** The body without its code blocks: what GitHub reads as Markdown. */
const outside = (body: string): string => body.replace(/^(`{3,})text\n[\s\S]*?\n\1$/gm, '');

it('hides whose Jira a ticket is in, and keeps its key', () => {
  const text = 'See https://acme.atlassian.net/browse/ABC-12 and Acme.Atlassian.net.';
  expect(hideJira(text)).toBe('See [jira]/browse/ABC-12 and [jira].');
});

describe('evidenceBody', () => {
  it('keeps every agent text inside a code block it cannot leave', () => {
    const text =
      '```\n@someone closes #7 <!-- x --> ![a](https://a.invalid/x.png)\n`````\n@someone';
    const body = evidenceBody(
      sample({
        coverage: text,
        contested: text,
        readFirst: text,
        ruleReasons: text,
        riskReasons: text,
        spec: text,
        testFiles: ['@someone.ts'],
        findings: [
          { lens: 'code', id: 'F1', severity: 'minor', title: '@someone', body: 'Scenario: x' },
        ],
      }),
    );
    expect(outside(body)).not.toMatch(/someone|#7|<!--|!\[/);
    expect(outside(body)).toContain('Closes #5');
  });

  it('names a Jira ticket and closes no issue of the same number', () => {
    const job = { ...newJob('ABC-12', T0), reviewRound: 1, ruleBand: 'low', riskBand: 'low' };
    const body = evidenceBody(sample({ job: job as Evidence['job'] }));
    expect(body).toMatch(/^Ticket: ABC-12\n/);
    expect(outside(body)).not.toMatch(/closes|#12|atlassian/i);
  });

  it('shows hidden characters and cuts between whole characters', () => {
    expect(quoted('a\u202Eb', 100, 'x')).toBe('```text\na<U+202E>b\n```');
    expect(quoted('ab\u{1F600}', 3, 'spec.md')).toMatch(
      /^```text\nab\n```\n\n\*\*Cut here:\*\* 2 /,
    );
  });

  it('stays under what GitHub accepts and says what was cut', () => {
    for (const long of ['x'.repeat(100_000), '`'.repeat(100_000), '``` '.repeat(25_000)]) {
      const all = { contested: long, coverage: long, riskReasons: long, ruleReasons: long };
      expect(evidenceBody(sample({ ...all, spec: long })).length).toBeLessThan(62_000);
    }
    const long = 'x'.repeat(100_000);
    const body = evidenceBody(
      sample({ contested: long, coverage: long, riskReasons: long, ruleReasons: long, spec: long }),
    );
    expect(body).toMatch(/\*\*Cut here:\*\* 80000 more characters are in `contested\.md`/);
    expect(body).toMatch(/more characters are in `spec\.md`/);
  });

  it('names what was not checked', () => {
    const low = evidenceBody(sample({ diffCut: true }));
    expect(low).toContain('No test was written before the build.');
    expect(low).toContain('Not reviewed on this band: security, ux.');
    expect(low).toContain('only its first part');
    const none = evidenceBody(sample({ noTests: 'only a text changes' }));
    expect(none).toContain('only a text changes');
    const tested = evidenceBody(sample({ testFiles: ['src/a.property.test.ts'] }));
    expect(tested).not.toContain('No test was written');
    expect(tested).toContain('src/a.property.test.ts');
  });
});

describe('hideFolders', () => {
  const folders = [
    ['C:\\Users\\First Last', '~'],
    ['D:\\first\\Temp', '<tmp>'],
    ['/home/first', '~'],
  ] as const;

  it.each([
    ['C:\\Users\\First Last\\p and c:/users/first last/q', '~\\p and ~/q'],
    ['/c/Users/First Last/p "D:\\\\first\\\\Temp\\\\x"', '~/p "<tmp>\\\\x"'],
    ['see /home/first/a.ts', 'see ~/a.ts'],
    ['/mnt/c/Users/First Last/p', '~/p'],
  ])('replaces the folder in %j', (text, shown) => {
    expect(hideFolders(text, folders)).toBe(shown);
  });

  it.each([
    'GET /api/users/{id} returns 404',
    'src/pages/home/Header.tsx',
    'clients/home/first/a.ts',
    '/home/firstborn/a',
  ])('leaves %j as it is', (text) => {
    expect(hideFolders(text, folders)).toBe(text);
  });
});

describe('pullTitle', () => {
  it.each(['fix(spine): read the file once', 'feat!: drop version 1', 'docs(claude,repo): x'])(
    'takes %j',
    (title) => {
      expect(pullTitle(`# ${title}\r\nmore`)).toBe(title);
    },
  );

  it.each([
    'Say what auth prints',
    'feat: Say what auth prints',
    'update: say it',
    'feat: say it.',
    `feat: ${'x'.repeat(70)}`,
    'fix: closes #12',
    'fix: ask @someone',
    'fix: a thing [skip ci]',
    'fix: see https://a.invalid',
    'fix: a\u200Bb',
    'fix: read C:\\Users\\first\\a',
    'fix: read /home/first/a',
  ])('refuses %j', (title) => {
    expect(() => pullTitle(`# ${title}\n`)).toThrow(DocumentRefusedError);
  });
});

describe('leaks', () => {
  it.each([
    ['a private key', ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' ')],
    ['a GitHub token', `x=gho_${'a1'.repeat(18)}`],
    ['an Anthropic token', `sk-ant-oat01-${'a'.repeat(20)}`],
    ['an AWS key', `AKIA${'A'.repeat(16)}`],
    ['an OpenAI key', `sk-proj-${'a-b_'.repeat(10)}`],
    ['a GitHub token', `'\\nTOKEN_ghp_${'b'.repeat(36)}'`],
  ])('finds %s', (kind, text) => {
    expect(leaksIn(`before\n${text}\nafter`)).toEqual([kind]);
  });

  it('lets hashes, ordinary words and example files pass', () => {
    expect(leaksIn(`sk-learn ${'a'.repeat(64)} task-based-approach ghp_short`)).toEqual([]);
    const files = (path: string) => leaksOf(new Map([[path, ['A=1']]]), ['web/.env.production']);
    expect(files('deploy/env/.env.example')).toEqual([]);
    expect(files('src/environment.ts')).toEqual([]);
    expect(files('deploy/.env.local')).toEqual(['a new environment file']);
    expect(files('prod.env')).toEqual(['a new environment file']);
    expect(files('web/.env.production')).toEqual([]);
  });
});
