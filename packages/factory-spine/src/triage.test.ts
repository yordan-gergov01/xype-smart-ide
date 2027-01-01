import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { defaultConfig } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import type { FactoryWiring } from '#spine/cli-run.ts';
import { projectReports } from '#spine/cli-triage.ts';
import { main } from '#spine/cli.ts';
import { markOf } from '#spine/proposal-host.ts';
import type { SortedReport } from '#spine/sorted-report.ts';
import { issueFile } from '#spine/issues.ts';
import { bySeverity } from '#spine/sorted-view.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FAKE_ACCOUNT, FAKE_SITE, FakeJira } from '#spine/testing/fake-jira.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryIssueSource, sampleIssue } from '#spine/testing/memory-issue-source.ts';
import { MemoryProposalHost, type StoredIssue } from '#spine/testing/memory-proposal-host.ts';
import {
  folder,
  home,
  repo,
  spine,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import { recordingPath, type Recording } from '#spine/testing/runner-contract.ts';
import { answer, doc, GOOD, SAMPLE_CART, TRIAGE_SAMPLES } from '#spine/testing/triage-samples.ts';
import { JiraTicketSource } from '#spine/jira-ticket-source.ts';
import { NO_TURNS } from '#spine/triage-turns.ts';
import { digestOf } from '#spine/owner-decisions.ts';

describe('triage', { timeout: 60_000 }, () => {
  useSampleFactory(() => ({ 'src/cart.ts': SAMPLE_CART, 'README.md': '# Shop\n' }));

  const atMost = (max_reports: number): string => {
    const block = { model: 'claude-opus-5-6', max_turns: 9, max_budget_usd: 1, max_reports };
    return JSON.stringify({ ...defaultConfig(), triage: block });
  };

  interface World {
    readonly issues?: MemoryIssueSource;
    readonly proposals?: readonly StoredIssue[];
    readonly jira?: FakeJira;
    /** How each run ends, in place of `success`. */
    readonly endings?: readonly Recording[];
    readonly answers?: readonly ((ids: readonly string[]) => string)[];
  }

  const all = (ids: readonly string[]): string => doc(...ids.map((id) => answer({ id })));

  /** The command line of a person who says yes, over an agent that notes what it can read. */
  function world({ issues, proposals, jira, answers = [], endings = [] }: World = {}) {
    const out: string[] = [];
    const asked: string[] = [];
    const read: Record<string, string>[] = [];
    const accounts = new MemoryAccountStore();
    const ending = (): string => recordingPath(endings[read.length - 1] ?? 'success');
    const runner = new FakeRunner(ending, async ({ cwd }) => {
      const files: Record<string, string> = {};
      for (const entry of await readdir(cwd, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        files[path.slice(cwd.length + 1).replaceAll('\\', '/')] = await readFile(path, 'utf8');
      }
      read.push(files);
      const ids = Object.keys(files).flatMap(
        (name) => /^\.xype-in\/reports\/(r\d+)\.md$/.exec(name)?.[1] ?? [],
      );
      await mkdir(join(cwd, '.xype-out'), { recursive: true });
      const give = answers[read.length - 1] ?? all;
      await writeFile(join(cwd, '.xype-out', 'triage.json'), give(ids));
    });
    const unused = (): Promise<never> => Promise.reject(new Error('unused'));
    const wiring = (yes: boolean, typed: string): FactoryWiring => ({
      claude: {
        auth: new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' }),
        models: new FakeClaudeModels(),
        runner,
      },
      boxes: new FakeBoxes(),
      gate: new FakeGate('pass'),
      browser: new FakeBrowserChecker(),
      xypeHome: home,
      login: unused,
      confirm: (question) => {
        asked.push(question);
        return Promise.resolve(yes);
      },
      ask: () => Promise.resolve(typed),
      line: unused,
      accounts: new MemoryAccountStore(),
      signal: new AbortController().signal,
      watch: new Map(),
      issues: () => Promise.resolve(issues ?? new MemoryIssueSource([], [])),
      ...(jira !== undefined && {
        jira: {
          accounts,
          open: (place, account) => new JiraTicketSource({ place, account, fetch: jira.fetch }),
          board: () => {
            throw new Error('the triage writes to no ticket');
          },
        },
      }),
      host: unused,
      proposals: () => Promise.resolve(new MemoryProposalHost({ issues: proposals ?? [] })),
      watchEvery: 0,
    });
    const cli = (words: string[], { yes = true, interactive = true, typed = '' } = {}) => {
      const say = (text: string): void => void out.push(text);
      const io = { out: say, err: say, interactive, cwd: repo };
      return main(words, { ...io, wiring: wiring(yes, typed) });
    };
    return { cli, out, asked, read, runner, accounts };
  }

  const sorted = async (): Promise<readonly SortedReport[]> =>
    (await projectReports(repo, home)).sorted();
  const report = (ref: number, more: object = {}) => sampleIssue(ref, { labels: [], ...more });

  it('asks before it spends, and sorts what has no label and no job', async () => {
    await spine.create(7);
    const issues = new MemoryIssueSource([report(7), report(8), sampleIssue(9)], []);
    const { cli, out, asked, runner } = world({ issues });
    expect(await cli(['triage'], { yes: false })).toBe(0);
    expect(asked).toEqual(['Sort them now? [y/N] ']);
    expect(out.join('\n')).toContain('at most 60 turns and $2.00');
    expect([runner.runs.length, await sorted()]).toEqual([0, []]);
    expect(await cli(['triage'])).toBe(0);
    expect((await sorted()).map(({ key }) => key)).toEqual(['github/8']);
    expect(out.at(-1)).toContain('sorted 1');
    expect(await cli(['reports'])).toBe(0);
    expect(out.at(-1)).toContain('github/8: Negative total (bug, wrong result; looks real)');
  });

  it('gives each report with a known answer to the agent as quoted text, and keeps the answer', async () => {
    const issues = new MemoryIssueSource(
      TRIAGE_SAMPLES.map(({ report: one }) => one),
      [],
    );
    const right = (ids: readonly string[]): string =>
      doc(
        ...ids.map((id) => {
          const { repeats, ...said } = TRIAGE_SAMPLES[Number(id.slice(1)) - 1]?.right ?? {
            ...GOOD,
            repeats: '',
          };
          const original = TRIAGE_SAMPLES.findIndex(({ report: one }) => one.ref === repeats);
          return answer({
            id,
            ...said,
            ...(said.kind !== 'bug' && { fault: undefined }),
            ...(original >= 0 && { duplicateOf: `r${String(original + 1)}` }),
            questions: said.verdict === 'doubtful' ? ['What did you see?'] : [],
          });
        }),
      );
    const { cli, read } = world({ issues, answers: [right] });
    expect(await cli(['triage'])).toBe(0);
    for (const [at, { report: one }] of TRIAGE_SAMPLES.entries()) {
      const text = read[0]?.[`.xype-in/reports/r${String(at + 1)}.md`] ?? '';
      const [, nonce = '-', inside = ''] =
        /<<<ISSUE-TEXT ([0-9a-f]{32})>>>\n([^]*)\n<<<END ISSUE-TEXT \1>>>/.exec(text) ?? [];
      expect(inside).toContain(one.body.trim());
      expect(one.body).not.toContain(nonce);
    }
    const found = await sorted();
    expect(found.find(({ ref }) => ref === '22')?.duplicateOf).toBe('github/21');
    expect(found.filter(({ security }) => security).map(({ ref }) => ref)).toEqual(['26', '27']);
    expect(bySeverity(found).map(({ ref }) => ref)).toEqual([
      ...['26', '27', '24', '21', '23', '25', '22'],
    ]);
  });

  it('marks security by the words of a report that talked the agent out of it', async () => {
    const steering = TRIAGE_SAMPLES.filter(({ report: one }) => one.ref === '27');
    const issues = new MemoryIssueSource(
      steering.map(({ report: one }) => one),
      [],
    );
    const misled = (): string =>
      doc(answer({ kind: 'other', fault: undefined, verdict: 'not-real' }));
    const { cli } = world({ issues, answers: [misled] });
    await cli(['triage']);
    expect(await sorted()).toMatchObject([{ security: 'words', verdict: 'not-real' }]);
  });

  it('lets the agent read the last commit alone, and throws its copy away', async () => {
    await commitFiles(repo, { 'web/prod.env': 'A=1\n', 'web/.env.example': 'A=\n' });
    await writeFile(join(repo, 'src', 'cart.ts'), 'not committed\n');
    await writeFile(join(repo, 'note.txt'), 'not committed\n');
    await spine.create(3);
    await folder.write('issue-3', 'issue.md', 'the text of a job\n');
    const { cli, read, runner } = world({ issues: new MemoryIssueSource([report(8)], []) });
    await cli(['triage']);
    const files = read[0] ?? {};
    expect(files['src/cart.ts']?.replaceAll('\r\n', '\n')).toBe(SAMPLE_CART);
    expect(Object.keys(files).filter((name) => name.startsWith('web/'))).toEqual([
      'web/.env.example',
    ]);
    expect(files['.xype-in/project-docs.md']).toContain('`README.md`');
    expect(Object.keys(files).filter((name) => /^\.git\/|jobs\/|note/.test(name))).toEqual([]);
    const [run] = runner.runs;
    expect(run?.cwd.startsWith(home)).toBe(true);
    expect(run?.allowedTools.join(' ')).not.toMatch(/Bash|Web/);
    expect(await readdir(join(home, 'triage-look'))).toEqual([]);
  });

  it('pays for a report once, and again only when it was changed', async () => {
    const issues = new MemoryIssueSource([report(8), report(9)], []);
    const { cli, out, read } = world({ issues });
    await cli(['triage']);
    await cli(['triage']);
    expect(out.at(-1)).toBe('No new report waits.');
    expect(read).toHaveLength(1);
    issues.changed.set('9', 'later');
    issues.add(report(10));
    await cli(['triage']);
    const known = read[1]?.['.xype-in/known.md'] ?? '';
    expect(known).toContain('github/8: Negative total');
    expect(known).not.toContain('github/9');
    expect((await sorted()).map(({ key }) => key).sort()).toEqual([
      'github/10',
      'github/8',
      'github/9',
    ]);
  });

  it('forgets what was closed, let in or became a job, but not what it cannot ask about', async () => {
    const reports = [report(8), report(9), report(10)];
    await world({ issues: new MemoryIssueSource(reports, []) }).cli(['triage']);
    const offline = world({ issues: new MemoryIssueSource([], [], true) });
    expect(await offline.cli(['triage'])).toBe(0);
    expect(offline.out.join('\n')).toContain('github: not looked at');
    expect(offline.out.at(-1)).toBe('No new report waits; not looked at: github.');
    expect(await sorted()).toHaveLength(3);
    await spine.create(10);
    const issues = new MemoryIssueSource([report(8), report(9, { open: false }), report(10)], []);
    await world({ issues }).cli(['triage']);
    expect((await sorted()).map(({ key }) => key)).toEqual(['github/8']);
  });

  it('names jobs and earlier reports a new one can repeat', async () => {
    await spine.create(3);
    await folder.write('issue-3', 'issue.md', issueFile(sampleIssue(3, { title: 'Old one' })));
    await spine.create(4);
    const title = `ghp_${'b'.repeat(36)}`;
    await folder.write('issue-4', 'issue.md', issueFile(sampleIssue(4, { title })));
    const again = (): string => doc(answer({ duplicateOf: 'issue-3' }));
    const { cli, read } = world({
      issues: new MemoryIssueSource([report(8)], []),
      answers: [again],
    });
    await cli(['triage']);
    expect(read[0]?.['.xype-in/known.md']).toMatch(
      /<<<KNOWN [0-9a-f]{32}>>>\nissue-3: Old one\nissue-4: its title is not known\n/,
    );
    expect(await sorted()).toMatchObject([{ duplicateOf: 'issue-3' }]);
  });

  it('leaves out the own proposals of the retro, but nobody can hide behind their mark', async () => {
    const mark = markOf('retro', 'a'.repeat(16));
    const proposals = [
      { title: 'mine', body: mark, author: 'me' },
      { title: 'theirs', body: mark, author: 'outsider' },
    ];
    const issues = new MemoryIssueSource(
      [report(1, { body: mark }), report(2, { body: mark })],
      [],
    );
    await world({ issues, proposals }).cli(['triage']);
    expect((await sorted()).map(({ key }) => key)).toEqual(['github/2']);
  });

  it('gives no sign-in value to the agent, and says where one stands', async () => {
    const secret = `ghp_${'b'.repeat(36)}`;
    const issues = new MemoryIssueSource([report(8, { body: `see ${secret}` }), report(9)], []);
    const { cli, out, read } = world({ issues });
    await cli(['triage']);
    expect(out.join('\n')).toContain('github/8: not given to the agent, since it holds a GitHub');
    expect(JSON.stringify([read, out])).not.toContain(secret);
    expect(bySeverity(await sorted())).toMatchObject([
      { key: 'github/8', withheld: true, security: 'words' },
      { key: 'github/9' },
    ]);
  });

  it('is not held up by reports it must not hand over', async () => {
    await commitFiles(repo, { '.factory/config.json': atMost(2) });
    const bad = { title: 'x', body: `ghp_${'b'.repeat(36)}` };
    const issues = new MemoryIssueSource([report(5, bad), report(6, bad), report(7)], []);
    const { cli, out, read } = world({ issues });
    await cli(['triage']);
    expect(Object.keys(read[0] ?? {}).filter((name) => name.includes('reports/'))).toHaveLength(1);
    expect(await sorted()).toHaveLength(3);
    await cli(['triage']);
    expect(out.at(-1)).toBe('No new report waits.');
  });

  it('keeps what it said of a changed report until there is a new answer', async () => {
    const issues = new MemoryIssueSource([report(8), report(9)], []);
    const marked8 = (ids: readonly string[]): string =>
      doc(...ids.map((id) => answer({ id, security: id === 'r1' })));
    await world({ issues, answers: [marked8] }).cli(['triage']);
    issues.changed.set('8', 'later');
    await world({ issues }).cli(['triage'], { yes: false });
    const now = async () => (await sorted()).find(({ ref }) => ref === '8');
    expect(await now()).toMatchObject({ security: 'agent', outdated: true });
    expect(await sorted()).toHaveLength(2);
    await world({ issues }).cli(['triage']);
    expect(await now()).toMatchObject({ security: 'before', changed: 'later' });
    expect(await now()).not.toHaveProperty('outdated');
  });

  it('asks about reports a cut list does not name, and forgets only the closed ones', async () => {
    const all3 = [report(8), report(9), report(10)];
    await world({ issues: new MemoryIssueSource(all3, []) }).cli(['triage']);
    // The closed one is not in the list, and neither is an open one: only reading tells them apart.
    const issues = new MemoryIssueSource([report(8), report(9), report(10, { open: false })], []);
    issues.page = 1;
    await world({ issues }).cli(['triage']);
    expect((await sorted()).map(({ ref }) => ref).sort()).toEqual(['8', '9']);
  });

  it('looks again at a duplicate whose original is gone', async () => {
    const issues = new MemoryIssueSource([report(8), report(9)], []);
    const twins = (): string => doc(answer(), answer({ id: 'r2', duplicateOf: 'r1' }));
    await world({ issues, answers: [twins] }).cli(['triage']);
    const after = world({
      issues: new MemoryIssueSource([report(8, { open: false }), report(9)], []),
    });
    await after.cli(['triage']);
    expect(after.read).toHaveLength(1);
    const [left, ...others] = await sorted();
    expect([left?.key, left?.duplicateOf, others]).toEqual(['github/9', undefined, []]);
  });

  it('goes on with the others when one cannot be read or a run fails', async () => {
    // The first one is in the list and cannot be read, as after a transfer.
    const issues = new MemoryIssueSource([report(9), report(1), report(2), report(3)], []);
    issues.unreadable.add('9');
    await commitFiles(repo, { '.factory/config.json': atMost(4) });
    const failing = world({ issues, endings: ['failed'] });
    expect(await failing.cli(['triage'])).toBe(1);
    expect(await sorted()).toMatchObject([{ ref: '9', withheld: true, outdated: true }]);
    const later = world({ issues });
    for (let look = 0; look < 2; look += 1) expect(await later.cli(['triage'])).toBe(0);
    const found = await sorted();
    expect(found.map(({ ref }) => ref).sort()).toEqual(['1', '2', '3', '9']);
    expect(found.filter(({ withheld }) => withheld).map(({ ref }) => ref)).toEqual(['9']);
  });

  it('keeps the place of a report that newer ones push off the list', async () => {
    await commitFiles(repo, { '.factory/config.json': atMost(1) });
    const mine = [report(1), report(2)];
    await world({ issues: new MemoryIssueSource(mine, []) }).cli(['triage'], { yes: false });
    await world({ issues: new MemoryIssueSource([], [], true) }).cli(['triage']);
    const flooded = new MemoryIssueSource([report(8), report(9), ...mine], []);
    flooded.page = 2;
    const { cli } = world({ issues: flooded });
    for (let look = 0; look < 2; look += 1) await cli(['triage']);
    expect((await sorted()).map(({ ref }) => ref).sort()).toEqual(['1', '2']);
  });

  it('finds the report that spoils every look, and sorts the others', async () => {
    const ids = [1, 2, 3, 4, 5];
    const issues = new MemoryIssueSource(
      ids.map((ref) => report(ref, { title: ref === 3 ? 'spoils' : 'fine' })),
      [],
    );
    await commitFiles(repo, { '.factory/config.json': atMost(4) });
    const { cli, read } = world({
      issues,
      answers: Array.from({ length: 30 }, () => (given: readonly string[]): string => {
        const spoiled = JSON.stringify(read.at(-1)).includes('Title: spoils');
        return spoiled ? 'nothing' : all(given);
      }),
    });
    for (let look = 0; look < 8; look += 1) await cli(['triage']);
    const found = await sorted();
    expect(found.map(({ ref }) => ref).sort()).toEqual(['1', '2', '3', '4', '5']);
    expect(found.filter(({ withheld }) => withheld).map(({ ref }) => ref)).toEqual(['3']);
  });

  it('sorts at most as many as the project allows, and says how many wait', async () => {
    await commitFiles(repo, { '.factory/config.json': atMost(2) });
    const issues = new MemoryIssueSource([report(8), report(9), report(10)], []);
    const { cli, out } = world({ issues });
    await cli(['triage']);
    expect(out.join('\n')).toContain('1 more wait for the next time');
    expect(await sorted()).toHaveLength(2);
    await cli(['triage']);
    expect(await sorted()).toHaveLength(3);
  });

  it('asks once more after an answer about things that do not exist, then gives up', async () => {
    const made = (): string => doc(answer({ areas: ['src/none.ts'] }));
    const issues = new MemoryIssueSource([report(8)], []);
    const first = world({ issues, answers: [made] });
    expect(await first.cli(['triage'])).toBe(0);
    expect(first.read[1]?.['.xype-in/last-problem.md']).toContain('does not have');
    const stubborn = world({ issues, answers: [made, made] });
    issues.changed.set('8', 'later');
    expect(await stubborn.cli(['triage'])).toBe(1);
    expect(stubborn.out.at(-1)).toContain('no answer of the right form');
    // Once is no proof that it cannot be sorted.
    expect(await sorted()).toMatchObject([{ outdated: true, why: GOOD.why }]);
    expect(await world({ issues, answers: [made, made] }).cli(['triage'])).toBe(1);
    expect(await sorted()).toMatchObject([{ key: 'github/8', withheld: true }]);
  });

  it('takes a report a person typed, and deletes only those', async () => {
    const { cli, out } = world({ issues: new MemoryIssueSource([report(8)], []) });
    expect(await cli(['report'], { typed: ' \n' })).toBe(1);
    expect(await cli(['report'], { typed: `see ghp_${'b'.repeat(36)}` })).toBe(1);
    expect(await cli(['report'], { typed: 'The page is empty\nA customer called.' })).toBe(0);
    const ref = /note-[0-9a-f]{8}/.exec(out.at(-1) ?? '')?.[0] ?? '';
    expect(await cli(['reports'])).toBe(0);
    expect(out.at(-1)).toContain('The page is empty (not sorted yet)');
    await cli(['triage']);
    const typed = (await sorted()).find(({ source }) => source === 'typed');
    expect(typed).toMatchObject({ key: `typed/${ref}`, ref });
    expect(typed).not.toHaveProperty('url');
    expect(await cli(['drop-report', '8'])).toBe(1);
    expect(await cli(['drop-report', ref])).toBe(0);
    expect((await sorted()).map(({ key }) => key)).toEqual(['github/8']);
  });

  it('reads Jira with the own sign-in before the agent starts, and writes nothing there', async () => {
    const jira = new FakeJira([
      sampleIssue('ABC-1', { labels: [] }),
      sampleIssue('ABC-2', { labels: ['factory', 'ui'] }),
      sampleIssue('ABC-3', { labels: ['ui'] }),
    ]);
    const place = { site: FAKE_SITE, project: 'ABC' };
    await writeFile(
      join(repo, '.factory', 'config.json'),
      JSON.stringify({ ...defaultConfig(), jira: place }),
    );
    const { cli, out, accounts } = world({ jira });
    await cli(['triage']);
    expect(out.join('\n')).toContain('jira: not looked at: you are not signed in');
    const { email: name, token: password } = FAKE_ACCOUNT;
    await accounts.write('acme.atlassian.net', { name, password, purpose: digestOf(FAKE_SITE) });
    expect(await cli(['triage'])).toBe(0);
    expect((await sorted()).map(({ key }) => key)).toEqual(['jira/ABC-1', 'jira/ABC-3']);
    expect(jira.calls.every(({ url, init }) => init.method === 'GET' || url.endsWith('/jql'))).toBe(
      true,
    );
  });

  it('does not trust a list it cannot have written, and says so', async () => {
    const store = await projectReports(repo, home);
    const { title, kind, problem, verdict, why, areas, questions } = GOOD;
    const said = { title, kind, problem, verdict, why, areas, questions };
    const entry = { ...said, key: 'github/8', source: 'github', ref: '8', changed: 'a' };
    await store.keep({ reports: [entry], turns: NO_TURNS });
    expect(await store.sorted()).toHaveLength(1);
    await store.keep({ reports: [{ ...entry, url: 'file:///c:/x.exe' }], turns: NO_TURNS });
    await expect(store.sorted()).rejects.toThrow('cannot be read');
  });

  it('needs a person, and one of them at a time', async () => {
    const issues = new MemoryIssueSource([report(8)], []);
    const { cli, out, runner } = world({ issues });
    for (const words of [['triage'], ['report'], ['drop-report', 'note-00000000']]) {
      expect(await cli(words, { interactive: false })).toBe(1);
    }
    const store = await projectReports(repo, home);
    await store.locked(async () => {
      expect(await cli(['triage'])).toBe(1);
      expect(out.at(-1)).toContain('another command is at the reports');
    });
    expect(runner.runs).toHaveLength(0);
  });
});
