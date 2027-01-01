import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { FactoryWiring } from '#spine/cli-run.ts';
import { main } from '#spine/cli.ts';
import { parseFactoryConfig, type RetroConfig } from '#spine/factory-config.ts';
import { newJob, type Job } from '#spine/job.ts';
import { markIn, markOf } from '#spine/proposal-host.ts';
import {
  parseRetroDoc,
  retroDraft,
  retroFingerprint,
  type RetroProposal,
} from '#spine/retro-docs.ts';
import { retro } from '#spine/retro.ts';
import type { JobRecord } from '#spine/scores.ts';
import { signalsOf, type SignalJobs } from '#spine/signals.ts';
import { SAMPLE_CHANGES } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { apply } from '#spine/testing/apply.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryProposalHost, type ProposalSetup } from '#spine/testing/memory-proposal-host.ts';
import {
  folder,
  home,
  repo,
  spine,
  useSampleFactory,
  verifyConfig,
} from '#spine/testing/orchestrator-harness.ts';
import { recordingPath, type Recording } from '#spine/testing/runner-contract.ts';
import type { FactoryEvent } from '#spine/transitions.ts';

const BLOCK = { model: 'claude-opus-5-5', max_turns: 30, max_budget_usd: 2, max_proposals: 2 };
const LIMITS: RetroConfig = {
  model: BLOCK.model,
  maxTurns: 30,
  maxBudgetUsd: 2,
  maxProposals: 2,
};
const ADDRESS = 'https://test.example.com';
const config = (more: object = {}) => verifyConfig(ADDRESS, { retro: BLOCK, ...more });
const NOTE: RetroProposal = {
  title: 'tell the builder to run the formatter',
  signal: 'checks-failed',
  jobs: ['issue-1', 'issue-2'],
  file: 'agents/builder.md',
  problem: 'Both first builds failed only on the formatting check.',
  change: 'Add the line: Run npm run format before you finish.',
};
const doc = (...proposals: readonly object[]): string => JSON.stringify({ proposals });

/** A retro agent that gives these answers; `read` holds its `.xype-in/` files of each run. */
function fakeRetro(answers: readonly string[], recording: Recording = 'success') {
  const read: Record<string, string>[] = [];
  const runner = new FakeRunner(recordingPath(recording), async ({ cwd }) => {
    const place = join(cwd, '.xype-in');
    const names = (await readdir(place, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    const texts = await Promise.all(names.map((name) => readFile(name, 'utf8')));
    const short = (name: string): string => name.slice(place.length + 1).replaceAll('\\', '/');
    read.push(Object.fromEntries(names.map((name, at) => [short(name), texts[at] ?? ''])));
    await mkdir(join(cwd, '.xype-out'), { recursive: true });
    await writeFile(join(cwd, '.xype-out', 'retro.json'), answers[read.length - 1] ?? doc());
  });
  return { runner, read };
}

describe('signalsOf', () => {
  const TO_GATE: readonly FactoryEvent[] = [
    { type: 'intake.accepted' },
    { type: 'spec.written' },
    { type: 'spec.approved' },
    { type: 'tests.written' },
    { type: 'build.done' },
  ];
  const TO_REVIEW: readonly FactoryEvent[] = [...TO_GATE, { type: 'gate.passed', band: 'low' }];
  const TO_VERIFY: readonly FactoryEvent[] = [
    ...TO_REVIEW,
    { type: 'review.passed' },
    { type: 'risk.assessed', band: 'low' },
    { type: 'pr.opened' },
    { type: 'merge.done' },
  ];
  const recordOf = (job: Job, more: Partial<JobRecord> = {}): JobRecord => ({
    job,
    runs: [],
    reviews: { lenses: [], unread: 0 },
    ...more,
  });
  const after = (issue: number, events: readonly FactoryEvent[]): Job =>
    events.reduce<Job>((job, event) => apply(job, event), newJob(issue, new Date(0)));
  /** The signals of two jobs that went the same way. */
  const twice = (events: readonly FactoryEvent[], more: Partial<JobRecord> = {}): string[] => [
    ...signalsOf([1, 2].map((issue) => recordOf(after(issue, events), more))).keys(),
  ];

  it.each<[string, readonly FactoryEvent[], readonly string[]]>([
    ['nothing after a smooth job', [...TO_VERIFY, { type: 'verify.passed' }], []],
    ['nothing after a job without an address', [...TO_VERIFY, { type: 'verify.skipped' }], []],
    [
      'a spec that was sent back',
      [...TO_GATE.slice(0, 2), { type: 'spec.changes-requested' }],
      ['spec-sent-back'],
    ],
    ['failed checks', [...TO_GATE, { type: 'gate.failed' }], ['checks-failed']],
    ['refused tests', [...TO_GATE.slice(0, -1), { type: 'build.disputed' }], ['tests-disputed']],
    ['a critical review', [...TO_REVIEW, { type: 'review.changes' }], ['review-sent-back']],
    ['a weak test', [...TO_REVIEW, { type: 'review.tests-weak' }], ['review-sent-back']],
    [
      'criteria that were not proven',
      [...TO_VERIFY, { type: 'verify.failed' }],
      ['needed-person', 'verify-failed'],
    ],
    [
      'only a stop when a review broke down',
      [...TO_REVIEW, { type: 'stage.failed' }],
      ['needed-person'],
    ],
    ['nothing when a person cancelled a spec', [...TO_GATE.slice(0, 2), { type: 'cancel' }], []],
  ])('finds %s', (_, events, expected) => {
    expect(twice(events)).toEqual(expected);
  });

  it('finds refuted findings and runs that used up a limit', () => {
    const lens = { lens: 'code', blockers: 1, majors: 1, refuted: 1, minors: 0 } as const;
    const run = {
      agent: 'builder',
      subtype: 'error_max_turns',
      isError: true,
      turns: 9,
      costUsd: 1,
    };
    expect(twice([], { reviews: { lenses: [lens], unread: 0 }, runs: [run] })).toEqual([
      'findings-refuted',
      'limit-reached',
    ]);
    expect(twice([], { reviews: { lenses: [{ ...lens, refuted: 0 }], unread: 0 } })).toEqual([]);
  });

  it('needs two jobs', () => {
    expect(signalsOf([recordOf(after(1, [...TO_GATE, { type: 'gate.failed' }]))]).size).toBe(0);
  });
});

describe('parseRetroDoc', () => {
  it('reads proposals and an empty list', () => {
    expect(parseRetroDoc(doc(NOTE))).toEqual([NOTE]);
    expect(parseRetroDoc(doc())).toEqual([]);
  });

  it.each([
    ['a file outside .factory/', { file: '../CLAUDE.md' }],
    ['the job files', { file: 'jobs/issue-1/job.json' }],
    ['an unknown signal', { signal: 'too-slow' }],
    ['a title that mentions someone', { title: 'ask @someone' }],
    ['a line break', { change: 'a\nb' }],
    ['a long change', { change: 'x'.repeat(1501) }],
    ['jobs that are no list', { jobs: 'issue-1' }],
    ['an unknown field', { approved: true }],
  ])('refuses %s', (_, wrong) => {
    expect(() => parseRetroDoc(doc({ ...NOTE, ...wrong }))).toThrow(/the agent's document/);
  });
});

describe('retroDraft', () => {
  const signals: SignalJobs = new Map([['checks-failed', ['issue-1', 'issue-2', 'issue-9']]]);
  const hide = { address: ADDRESS, folders: [['C:\\work\\shop', '.']] as const };

  it("gives the spine's numbers, the agent's text in blocks, and its own mark last", () => {
    const quoting = { ...NOTE, change: `See ${markOf('explorer', 'a'.repeat(16))}` };
    const draft = retroDraft(quoting, { signals, jobs: 12 }, hide);
    if ('leaks' in draft) throw new Error('not expected');
    expect(draft.title).toBe('Retro: tell the builder to run the formatter');
    expect(draft.body).toContain('In 3 of the last 12 jobs the first build failed the checks');
    expect(draft.body).toContain('rests on: issue-1, issue-2.');
    expect(draft.body).toContain('```text\nBoth first builds');
    expect(markIn(draft.body)).toEqual({
      kind: 'retro',
      fingerprint: retroFingerprint('checks-failed', 'agents/builder.md'),
    });
  });

  it("hides the person's folder and the address, and holds back sign-in values", () => {
    const told = {
      ...NOTE,
      problem: `C:\\work\\shop\\a.ts calls ${ADDRESS}/x for acme.atlassian.net`,
    };
    const draft = retroDraft(told, { signals, jobs: 3 }, hide);
    expect(JSON.stringify(draft)).not.toMatch(/work|test\.example|acme/);
    const leak = { ...NOTE, change: `use ghp_${'a'.repeat(36)}` };
    expect(retroDraft(leak, { signals, jobs: 3 }, hide)).toEqual({ leaks: ['a GitHub token'] });
  });
});

describe('retro', () => {
  useSampleFactory();
  const signals: SignalJobs = new Map([['checks-failed', ['issue-1', 'issue-2']]]);
  const look = { signals, inputs: { 'scores.md': 'x\n' }, known: new Set<string>() };

  async function ask(answers: readonly string[], known = look.known, recording?: Recording) {
    const { runner, read } = fakeRetro(answers, recording);
    const work = join(home, 'work');
    await mkdir(work);
    const deps = {
      runner,
      work,
      systemPromptFile: join(home, 'retro.md'),
      report: () => undefined,
    };
    const signal = new AbortController().signal;
    return { read, runner, result: await retro(deps, LIMITS, { ...look, known }, signal) };
  }

  it('drops what the records do not carry, a repeated pair and what is over the cap', async () => {
    const at = (file: string) => ({ ...NOTE, file });
    const { result } = await ask([
      doc(
        { ...NOTE, jobs: ['issue-1'] },
        { ...NOTE, jobs: ['issue-1', 'issue-1'] },
        { ...NOTE, jobs: ['issue-1', 'issue-3'] },
        { ...NOTE, signal: 'needed-person' },
        NOTE,
        { ...NOTE, title: 'in other words' },
        at('checks.sh'),
        at('risk.json'),
      ),
    ]);
    expect(result.proposals).toEqual([NOTE, at('checks.sh')]);
    expect(result.dropped.map((why) => why.replace(/^.*: /, ''))).toEqual([
      'it names fewer than 2 jobs',
      'it names fewer than 2 jobs',
      'a job it names does not show the signal',
      'a job it names does not show the signal',
      'it was proposed before',
      'there are more than the config allows',
    ]);
  });

  it('tells the agent what is settled and drops it all the same', async () => {
    const known = new Set([retroFingerprint(NOTE.signal, NOTE.file)]);
    const { read, result } = await ask([doc(NOTE)], known);
    expect(read[0]?.['settled.md']).toBe('- checks-failed: agents/builder.md\n');
    expect(result.proposals).toEqual([]);
  });

  it('gives a wrong answer one more try with the reason and what is left of the turns', async () => {
    const { read, runner, result } = await ask(['no JSON', doc(NOTE)]);
    expect(read[1]?.['last-problem.md']).toContain('is not JSON');
    expect(runner.runs.map((run) => run.maxTurns)).toEqual([30, 27]);
    expect(result).toMatchObject({ proposals: [NOTE], turns: 6 });
  });

  it('gives up after two wrong answers', async () => {
    await expect(ask(['no JSON', '{}', doc(NOTE)])).rejects.toThrow(/no answer of the right form/);
  });

  it('takes nothing from a run that hit a limit', async () => {
    await expect(ask([doc(NOTE)], undefined, 'max-turns')).rejects.toThrow(/used up its limits/);
  });
});

describe('xype-factory retro', { timeout: 60_000 }, () => {
  useSampleFactory(() => config());

  /** Jobs 1..count; each failed its checks once and passed them then. */
  async function jobs(count: number): Promise<void> {
    for (let issue = 1; issue <= count; issue += 1) {
      const { id } = await spine.create(issue);
      await spine.send(id, { type: 'intake.accepted' });
      await spine.send(id, { type: 'spec.written' });
      await spine.decide(id, { type: 'spec.approved' });
      await spine.send(id, { type: 'tests.written' });
      await spine.send(id, { type: 'build.done' });
      await spine.send(id, { type: 'gate.failed' });
      await spine.send(id, { type: 'build.done' });
      await spine.send(id, { type: 'gate.passed', band: 'low' });
      await folder.write(id, 'gate-failed.log', `${'early '.repeat(2000)}\nformat: 1 file wrong\n`);
      await folder.write(id, 'issue.md', 'the text of the issue\n');
    }
  }

  function commandLine(setup: ProposalSetup = {}, answers = [doc(NOTE)]) {
    const host = new MemoryProposalHost(setup);
    const said = { out: [] as string[], err: [] as string[], asked: [] as string[] };
    const agent = fakeRetro(answers);
    const unused = () => Promise.reject(new Error('not used here'));
    const wiring = (yes: boolean[]): FactoryWiring => ({
      claude: {
        auth: new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' }),
        models: new FakeClaudeModels(),
        runner: agent.runner,
      },
      boxes: new FakeBoxes(),
      gate: new FakeGate('pass'),
      browser: new FakeBrowserChecker(),
      xypeHome: home,
      login: unused,
      confirm: (question) => {
        said.asked.push(question);
        return Promise.resolve(yes.shift() ?? false);
      },
      ask: unused,
      line: () => Promise.reject(new Error('unused')),
      accounts: new MemoryAccountStore(),
      signal: new AbortController().signal,
      watch: new Map(),
      issues: unused,
      host: unused,
      proposals: () => Promise.resolve(host),
      watchEvery: 0,
    });
    const cli = (yes: boolean[] = [], interactive = true): Promise<number> =>
      main(['retro'], {
        out: (text) => said.out.push(text),
        err: (text) => said.err.push(text),
        interactive,
        cwd: repo,
        wiring: wiring(yes),
      });
    return { ...said, ...agent, cli, host };
  }

  it('spends nothing while no trouble shows in two jobs', async () => {
    await jobs(1);
    const { cli, out, asked, runner } = commandLine();
    expect(await cli([true, true])).toBe(0);
    expect(out.join('\n')).toContain('Nothing to learn yet');
    expect([...asked, ...runner.runs]).toHaveLength(0);
  });

  it('asks before it spends and before each issue, and does not propose it again', async () => {
    await jobs(2);
    const second = { ...NOTE, title: 'format in the checks', file: 'checks.sh' };
    const { cli, out, asked, host, runner } = commandLine({}, [doc(NOTE, second), doc(NOTE)]);
    expect(await cli([false])).toBe(0);
    expect(runner.runs).toHaveLength(0);
    expect(out.join('\n')).toContain('failed the checks: issue-1, issue-2');
    expect(out.join('\n')).toContain('at most 30 turns and $2.00');
    expect(await cli([true, false, true])).toBe(0);
    expect(asked.slice(-2)).toEqual([
      'Create this issue on github.com/sample/repo? [y/N] ',
      'Create this issue on github.com/sample/repo? [y/N] ',
    ]);
    expect(host.issues.map(({ title }) => title)).toEqual(['Retro: format in the checks']);
    await cli([true, true]);
    expect(host.issues).toHaveLength(2);
    expect(await readdir(join(home, 'retro'))).toEqual([]);
  });

  it('shows the agent why the checks failed, never the issue or a sign-in value', async () => {
    await jobs(2);
    await folder.write('issue-1', 'owner-notes.md', `the token is ghp_${'b'.repeat(36)}\n`);
    await folder.write('issue-2', 'round-1/review-code.md', SAMPLE_CHANGES);
    await commitFiles(repo, { '.factory/agents/builder.md': 'Use tabs.\n' });
    const { cli, read, runner } = commandLine();
    await cli([true]);
    const [files = {}] = read;
    expect(Object.keys(files).sort()).toEqual(
      [
        'jobs/issue-1.md',
        'jobs/issue-2.md',
        'overlay/agents-builder.md',
        'overlay/agents-intake.md',
        'overlay/checks.sh',
        'overlay/config.json',
        'overlay/deep-checks.sh',
        'overlay/risk.json',
        'scores.md',
        'signals.md',
      ].sort(),
    );
    expect(files['jobs/issue-1.md']).toMatch(/cut here: [1-9]\d* more[^]*format: 1 file wrong/);
    expect(files['jobs/issue-1.md']).toContain('gate -> build: gate.failed (spine)');
    expect(files['jobs/issue-1.md']).toContain('Withheld: it holds a GitHub token.');
    expect(files['jobs/issue-2.md']).toContain('review-code.md');
    expect(JSON.stringify(files)).not.toMatch(/the text of the issue|ghp_/);
    expect(runner.runs[0]?.cwd.startsWith(home)).toBe(true);
    expect(runner.runs[0]?.allowedTools).not.toContain('Bash');
  });

  it('runs nothing while the earlier proposals cannot be read', async () => {
    await jobs(2);
    const { cli, runner } = commandLine({ broken: true });
    expect(await cli([true, true])).toBe(1);
    expect(runner.runs).toHaveLength(0);
  });

  it('still shows the other proposals when one cannot be created, and says so', async () => {
    await jobs(2);
    const answers = [doc(NOTE, { ...NOTE, title: 'the second', file: 'checks.sh' })];
    const { cli, out } = commandLine({ autoLabels: ['factory'] }, answers);
    expect(await cli([true, true, true])).toBe(1);
    expect(out.join('\n')).toContain('not created as it should be');
    expect(out.join('\n')).toContain('=== Retro: the second');
  });

  it('looks at the newest 20 jobs only', async () => {
    await jobs(2);
    for (let issue = 3; issue <= 21; issue += 1) await spine.create(issue);
    const { cli, out } = commandLine();
    expect(await cli([true])).toBe(0);
    expect(out.join('\n')).toContain('Nothing to learn yet');
  });

  it('hides its own folder in the issue and clears what an old retro left', async () => {
    await jobs(2);
    const [old, young] = [join(home, 'retro', 'look-old'), join(home, 'retro', 'look-young')];
    await mkdir(join(old, 'work'), { recursive: true });
    await mkdir(young);
    await utimes(old, 1, 1);
    const told = { ...NOTE, problem: `It ran in ${home}/worktrees/x.` };
    const { cli, host } = commandLine({}, [doc(told)]);
    expect(await cli([true, true])).toBe(0);
    expect(host.issues[0]?.body).toContain('It ran in <xype>/worktrees/x.');
    expect(await readdir(join(home, 'retro'))).toEqual(['look-young']);
  });

  it('leaves a held job out, and does not start while one is held for all', async () => {
    await jobs(3);
    await folder.write('issue-3', 'integrity-hold.txt', 'user/gitconfig\n');
    const { cli, out, err, runner } = commandLine();
    expect(await cli([true, true])).toBe(1);
    expect(err.at(-1)).toContain('issue-3');
    await folder.write('issue-2', 'integrity-hold.txt', 'user/gitconfig\n');
    expect(await cli([true, true])).toBe(0);
    expect(out.join('\n')).toContain('Nothing to learn yet');
    expect(out).toContain('Left out, held by the integrity check: 2');
    expect(runner.runs).toHaveLength(0);
  });

  it('needs a person and its block in the config', async () => {
    await jobs(2);
    const { cli, err, runner } = commandLine();
    expect(await cli([true, true], false)).toBe(1);
    expect(err.at(-1)).toContain('interactive terminal');
    await commitFiles(repo, verifyConfig(ADDRESS));
    expect(await cli([true, true])).toBe(1);
    expect(err.at(-1)).toContain('needs the block "retro"');
    expect(runner.runs).toHaveLength(0);
  });

  it('refuses a block with unknown fields or limits out of range', () => {
    const read = (block: object) => () =>
      parseFactoryConfig(config({ retro: { ...BLOCK, ...block } })['.factory/config.json'] ?? '');
    expect(read({})().retro).toEqual(LIMITS);
    expect(read({ max_minutes: 5 })).toThrow(/retro has unknown fields/);
    expect(read({ max_proposals: 11 })).toThrow(/retro\.max_proposals/);
  });
});
