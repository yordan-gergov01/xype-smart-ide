import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect } from 'vitest';

import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';
import { JiraBoard } from '#spine/jira-board.ts';
import { JiraTicketSource } from '#spine/jira-ticket-source.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FAKE_ACCOUNT, FAKE_SITE, FakeJira } from '#spine/testing/fake-jira.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { removeTestDir, sampleFactoryRepo } from '#spine/testing/git-repo.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { MemoryEventSink } from '#spine/testing/memory-event-sink.ts';
import { MemoryTicketNews } from '#spine/testing/memory-ticket-news.ts';
import { MemoryIssueSource, sampleIssue } from '#spine/testing/memory-issue-source.ts';

export let home: string;
export let repo: string;
export let jira: FakeJira;
export let accounts: MemoryAccountStore;
export let sink: MemoryEventSink;
export let news: MemoryTicketNews;
export let out: string[];
export let asked: string[];

/** Another Jira than the one every test begins with. */
export function useJira(other: FakeJira): void {
  jira = other;
}

/** A sample project, a person and their Jira, new for each test of the file. */
export function useJiraDesk(): void {
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'xype-jira-'));
    repo = await sampleFactoryRepo();
    accounts = new MemoryAccountStore();
    sink = new MemoryEventSink();
    news = new MemoryTicketNews();
    jira = new FakeJira([
      sampleIssue('ABC-1', { title: 'Old', priority: 'Low' }),
      sampleIssue('ABC-12', { title: 'Greet people', body: 'Say hello.\n', priority: 'High' }),
      sampleIssue('ABC-13', { labels: [] }),
      sampleIssue('ABC-20', { open: false }),
      sampleIssue('ABC-21', { body: 'x'.repeat(65_537), priority: 'Lowest' }),
      sampleIssue('ABC-22', { duplicateOf: 'ABC-1', priority: 'Lowest' }),
    ]);
    jira.moved.set('ABC-23', 'ABC-1');
    out = [];
    asked = [];
  });

  /** Whatever a command did, the token is in nothing it said. */
  afterEach(async () => {
    expect(out.join('\n')).not.toContain(FAKE_ACCOUNT.token);
    await Promise.all([removeTestDir(home), removeTestDir(repo)]);
  });
}

export interface Person {
  readonly yes?: boolean;
  readonly interactive?: boolean;
  readonly types?: readonly string[];
  /** Happens while the person reads the question. */
  readonly meanwhile?: () => void;
  readonly issues?: MemoryIssueSource;
  readonly stop?: AbortController;
}

export const issue12 = (): MemoryIssueSource =>
  new MemoryIssueSource([sampleIssue(12)], ['writer']);

export function wiring({ yes = true, types = [], meanwhile, issues, stop }: Person): FactoryWiring {
  const typed = [...types];
  const wait = (): Promise<void> => Promise.resolve();
  const unused = (): Promise<never> => Promise.reject(new Error('not used here'));
  const runner = new FakeRunner(recordingPath('success'), fakeAgents({}).act);
  return {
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
      meanwhile?.();
      return Promise.resolve(yes);
    },
    ask: unused,
    line: (question, hidden) => {
      asked.push(`${hidden ? 'hidden: ' : ''}${question}`);
      return Promise.resolve(typed.shift() ?? '');
    },
    accounts: new MemoryAccountStore(),
    signal: (stop ?? new AbortController()).signal,
    watch: new Map(),
    issues: () => Promise.resolve(issues ?? issue12()),
    jira: {
      accounts,
      open: (place, account) => new JiraTicketSource({ place, account, fetch: jira.fetch, wait }),
      board: (place, account) => new JiraBoard({ place, account, fetch: jira.fetch, wait }),
    },
    host: () => Promise.resolve(new MemoryCodeHost()),
    proposals: unused,
    watchEvery: 0,
    hub: { sink, news, account: 'a', address: 'https://hub.example.com' },
  };
}

export function cli(args: string[], person: Person = {}): Promise<number> {
  const say = (text: string): void => {
    out.push(text);
  };
  const { interactive = true } = person;
  const io = { out: say, err: say, interactive, cwd: repo, clock: new FakeClock() };
  return main(args, { ...io, wiring: wiring(person) });
}

export const SIGN_IN = [
  `${FAKE_SITE.toUpperCase()}/`,
  'abc',
  FAKE_ACCOUNT.email,
  FAKE_ACCOUNT.token,
];
export const configPath = (): string => join(repo, '.factory', 'config.json');
export const config = async (): Promise<Record<string, unknown>> =>
  JSON.parse(await readFile(configPath(), 'utf8')) as Record<string, unknown>;
export const said = (): string => out.join('\n');
