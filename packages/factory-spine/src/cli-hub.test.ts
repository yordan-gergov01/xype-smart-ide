import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { HubAccess } from '#spine/cli-hub.ts';
import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { gitValue } from '#spine/git.ts';
import type { HubEvent } from '#spine/hub-events.ts';
import { fakeAgents, SAMPLE_SPEC } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { FakeClaudeModels } from '#spine/testing/fake-claude-models.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { removeTestDir, sampleFactoryRepo } from '#spine/testing/git-repo.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { MemoryEventSink } from '#spine/testing/memory-event-sink.ts';
import { MemoryIssueSource, sampleIssue } from '#spine/testing/memory-issue-source.ts';
import { MemoryTicketNews } from '#spine/testing/memory-ticket-news.ts';
import { verifyConfig } from '#spine/testing/orchestrator-harness.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';

let repo: string;
let home: string;
let out: string[];
let sink: MemoryEventSink;
let hub: HubAccess | undefined;
let wiring: FactoryWiring;

async function setUp(): Promise<void> {
  repo = await sampleFactoryRepo(verifyConfig('https://test.example.com'));
  await gitValue(repo, ['remote', 'add', 'origin', 'https://github.com/Acme/Shop.git']);
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  out = [];
  sink = new MemoryEventSink();
  hub = { sink, news: new MemoryTicketNews(), account: 'a', address: 'https://hub.example.com' };
  const host = new MemoryCodeHost();
  const source = new MemoryIssueSource([sampleIssue(5)], ['writer']);
  wiring = {
    claude: {
      auth: new FakeClaudeAuth({ loggedIn: true, method: 'claude.ai' }),
      models: new FakeClaudeModels(),
      runner: new FakeRunner(recordingPath('success'), fakeAgents({}).act),
    },
    boxes: new FakeBoxes({ use: { peakMb: 812, cpuMs: 64_000, outOfMemory: false } }),
    gate: new FakeGate('pass'),
    browser: new FakeBrowserChecker(),
    xypeHome: home,
    login: () => Promise.resolve(0),
    confirm: () => Promise.resolve(true),
    ask: () => Promise.resolve(''),
    line: () => Promise.reject(new Error('unused')),
    accounts: new MemoryAccountStore(),
    signal: new AbortController().signal,
    watch: new Map(),
    issues: () => Promise.resolve(source),
    host: () => Promise.resolve(host),
    proposals: () => Promise.reject(new Error('unused')),
    watchEvery: 0,
  };
}

async function tearDown(): Promise<void> {
  await removeTestDir(repo);
  await removeTestDir(home);
}

beforeEach(setUp);
afterEach(tearDown);

const cli = (...args: string[]): Promise<number> =>
  main(args, {
    out: (text) => out.push(text),
    err: (text) => out.push(text),
    interactive: true,
    cwd: repo,
    clock: new FakeClock(),
    wiring: { ...wiring, hub },
  });

/** One job from its issue to the checked merge, every command a process of its own. */
async function wholeJob(): Promise<void> {
  for (const words of [
    ['create', '5'],
    ['run', 'issue-5'],
    ['approve-spec', 'issue-5'],
    ['run', 'issue-5'],
    ['merge', 'issue-5'],
    ['run', 'issue-5'],
  ]) {
    expect(await cli(...words), out.join('\n')).toBe(0);
  }
}

const numbered = (events: readonly HubEvent[]): unknown[] =>
  events.map((event, index) => ({
    ...event,
    event_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    // Else every change of a prompt would change the recording.
    ...('instructions' in event && {
      instructions: event.instructions.replace(/^[0-9a-f]{12}$/, '0123456789ab'),
    }),
  }));

describe('jobs reported to the hub', { timeout: 120_000 }, () => {
  it('reports a whole job in the shape the hub accepts, with no text, path or session id', async () => {
    await wholeJob();
    // The hub's own tests post this file (server/tests/unit/backend/test_spine_events.py).
    await expect(`${JSON.stringify(numbered(sink.stored), null, 2)}\n`).toMatchFileSnapshot(
      'testing/recordings/hub-events.json',
    );
    const sent = JSON.stringify(sink.stored);
    const session = /"sessionId":"([^"]+)"/.exec(
      await readFile(join(repo, '.factory', 'jobs', 'issue-5', 'runs.jsonl'), 'utf8'),
    )?.[1];
    expect(session).toBeDefined();
    const { title, body } = sampleIssue(5);
    const lines = [...SAMPLE_SPEC.split('\n'), title, ...body.split('\n')];
    for (const text of [session ?? '', repo, home, ...lines.filter((line) => line.length > 8)]) {
      expect(sent).not.toContain(text);
    }
  });

  it('reports merged work that failed its checks and was closed by the person', async () => {
    // The address answers, but no check passes.
    const browser = new FakeBrowserChecker(({ steps }) =>
      steps.length === 1 ? 'pass' : 'mismatch',
    );
    wiring = { ...wiring, browser };
    await wholeJob();
    expect(await cli('finish-unverified', 'issue-5')).toBe(0);
    expect(sink.stored.slice(-4)).toMatchObject([
      { type: 'agent.finished', agent: 'verifier' },
      { type: 'answer.checked', agent: 'verifier', accepted: true },
      { name: 'verify.failed', actor: 'spine', entered: { status: 'needs-human' } },
      { name: 'verify.waived', actor: 'human', entered: { stage: 'verify', status: 'done' } },
    ]);
  });

  it('reports that a run was cut off once it is recovered', async () => {
    expect(await cli('create', '5')).toBe(0);
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    const lock = join(repo, '.factory', 'jobs', 'issue-5', 'run.lock');
    await writeFile(lock, `${String(pid)} 1000 x\n`);
    expect(await cli('recover', 'issue-5'), out.join('\n')).toBe(0);
    expect(sink.stored.at(-1)).toMatchObject({
      type: 'trouble.recorded',
      stage: 'intake',
      trouble: 'lock',
    });
  });

  it('ends with the same job when the hub is down, and says nothing about it', async () => {
    hub = undefined;
    await wholeJob();
    const alone = { job: await new FsJobStore(repo).get('issue-5'), lines: out.length };
    await tearDown();
    await setUp();
    sink.trouble = 'unreachable';
    await wholeJob();
    expect(await new FsJobStore(repo).get('issue-5')).toEqual(alone.job);
    expect(out).toHaveLength(alone.lines);
    expect(await cli('hub')).toBe(1);
    expect(out.at(-1)).toContain('no usable answer');
    sink.trouble = undefined;
    expect(await cli('hub')).toBe(0);
    expect(out.at(-1)).toMatch(/^sent now: \d\d, refused: 0, waiting: 0$/);
  });

  it('ends soon when the hub takes a request and never answers', async () => {
    sink.gate = new Promise(() => undefined);
    const started = performance.now();
    expect(await cli('create', '5')).toBe(0);
    expect(performance.now() - started).toBeLessThan(15_000);
    expect((await new FsJobStore(repo).get('issue-5')).stage).toBe('intake');
  });

  it('writes and sends nothing when no hub is set up', async () => {
    hub = undefined;
    expect(await cli('create', '5')).toBe(0);
    expect(await readdir(home)).not.toContain('hub-outbox');
    expect(await cli('hub')).toBe(0);
    expect(out.at(-1)).toContain('not set up');
  });

  it('runs jobs with broken settings, and says what is wrong when asked', async () => {
    hub = { problem: 'XYPE_HUB_URL must be https://<host>' };
    expect(await cli('create', '5')).toBe(0);
    expect(await cli('hub')).toBe(1);
    expect(out.at(-1)).toContain('XYPE_HUB_URL');
  });

  it('reports nothing for a project that is not on github.com', async () => {
    await gitValue(repo, ['remote', 'set-url', 'origin', 'https://example.com/a/b.git']);
    expect(await cli('create', '5')).toBe(0);
    expect(sink.sends).toEqual([]);
    expect(await cli('hub')).toBe(1);
  });
});
