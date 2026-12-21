import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AuthStatus } from '#spine/claude-auth.ts';
import { main } from '#spine/cli.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { gitValue } from '#spine/git.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { Spine } from '#spine/spine.ts';
import { FakeClaudeAuth } from '#spine/testing/fake-claude-auth.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { commitFiles, removeTestDir, sampleFactoryRepo } from '#spine/testing/git-repo.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';

const SUBSCRIPTION: AuthStatus = { loggedIn: true, method: 'claude.ai' };

let repo: string;
let home: string;
let out: string[];
let err: string[];
let questions: string[];
let logins: number;
let runner: FakeRunner;

beforeEach(async () => {
  repo = await sampleFactoryRepo();
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  out = [];
  err = [];
  questions = [];
  logins = 0;
  runner = new FakeRunner(recordingPath('success'), fakeAgents({}).act);
  await new Spine(new FsJobStore(repo), new FakeClock()).create(5);
});

afterEach(async () => {
  await removeTestDir(repo);
  await removeTestDir(home);
});

interface Options {
  readonly status?: AuthStatus | 'missing';
  readonly answer?: boolean;
  readonly interactive?: boolean;
  readonly stopBefore?: 'build';
  /** Runs while the person is asked (for example, a commit landing meanwhile). */
  readonly whileAsking?: () => Promise<void>;
}

function wiring(options: Options): FactoryWiring {
  const status = options.status ?? SUBSCRIPTION;
  return {
    claude: status === 'missing' ? undefined : { auth: new FakeClaudeAuth(status), runner },
    gate: new FakeGate('pass'),
    xypeHome: home,
    login: () => {
      logins += 1;
      return Promise.resolve(0);
    },
    confirm: async (question) => {
      questions.push(question);
      await options.whileAsking?.();
      return options.answer ?? true;
    },
    signal: new AbortController().signal,
    watch: new Map(),
    stopBefore: options.stopBefore,
  };
}

const cli = (args: string[], options: Options = {}): Promise<number> =>
  main(args, {
    out: (t) => out.push(t),
    err: (t) => err.push(t),
    interactive: options.interactive ?? true,
    cwd: repo,
    clock: new FakeClock(),
    wiring: wiring(options),
  });

describe('xype-factory run', { timeout: 60_000 }, () => {
  it('shows the plan, asks, and runs the job until it waits for a person', async () => {
    expect(await cli(['run', 'issue-5'])).toBe(0);
    expect(questions).toHaveLength(1);
    expect(out.some((l) => l.includes('claude-opus-5-5') && l.includes('$10.00'))).toBe(true);
    expect(out.at(-1)).toBe('issue-5\tspec-approval\twaiting-human');
  });

  it('starts the job from the base the person saw, even if a commit lands meanwhile', async () => {
    const seen = await gitValue(repo, ['rev-parse', 'HEAD']);
    await cli(['run', 'issue-5'], {
      whileAsking: async () => {
        await commitFiles(repo, { 'later.md': 'later\n' });
      },
    });
    expect(out.some((l) => l.includes(`base ${seen.slice(0, 12)}`))).toBe(true);
    const base = await readFile(join(repo, '.factory', 'jobs', 'issue-5', 'base', 'sha'), 'utf8');
    expect(base.trim()).toBe(seen);
  });

  it('stops a real run before build and then has nothing to run', async () => {
    await cli(['run', 'issue-5']);
    await new Spine(new FsJobStore(repo), new FakeClock()).decide('issue-5', {
      type: 'spec.approved',
    });
    out = [];
    expect(await cli(['run', 'issue-5'], { stopBefore: 'build' })).toBe(0);
    expect(out.at(-1)).toMatch(/build\tactive: real runs stop here until slice 4\.3/);
    expect(runner.runs).toHaveLength(2);
  });

  it('runs nothing when the person says no', async () => {
    expect(await cli(['run', 'issue-5'], { answer: false })).toBe(0);
    expect(out.at(-1)).toBe('Nothing ran.');
    expect(runner.runs).toHaveLength(0);
    expect(await lstatIfAny(join(repo, '.factory', 'jobs', 'issue-5', 'base'))).toBeUndefined();
  });

  it.each([
    ['without a terminal', { interactive: false }, /interactive terminal/],
    ['when claude is missing', { status: 'missing' as const }, /not found/],
    ['when signed out', { status: { loggedIn: false, method: 'none' } }, /not signed in/],
    ['with an API key', { status: { loggedIn: true, method: 'api_key' } }, /API-key mode is off/],
  ])('refuses %s and asks nothing', async (_what, options: Options, message) => {
    expect(await cli(['run', 'issue-5'], options)).toBe(1);
    expect(err.join('\n')).toMatch(message);
    expect(questions).toHaveLength(0);
    expect(runner.runs).toHaveLength(0);
  });

  it('asks nothing for a job that waits for a person', async () => {
    await cli(['run', 'issue-5']);
    questions = [];
    expect(await cli(['run', 'issue-5'])).toBe(0);
    expect(out.at(-1)).toMatch(/nothing to run/);
    expect(questions).toHaveLength(0);
  });
});

describe('xype-factory cancel', { timeout: 60_000 }, () => {
  it("removes a cancelled job's worktree", async () => {
    await cli(['run', 'issue-5']);
    const [project] = await readdir(join(home, 'worktrees'));
    const tree = join(home, 'worktrees', project ?? '', 'issue-5');
    expect(await lstatIfAny(tree)).toBeDefined();
    expect(await cli(['cancel', 'issue-5'])).toBe(0);
    expect(await lstatIfAny(tree)).toBeUndefined();
  });
});

describe('xype-factory auth and login', () => {
  it('prints only whether claude is found and the sign-in method', async () => {
    expect(await cli(['auth'])).toBe(0);
    expect(out).toEqual(['claude: found\nsign-in: claude.ai']);
    out = [];
    expect(await cli(['auth'], { status: 'missing' })).toBe(1);
    expect(out[0]).toMatch(/^claude: not found/);
  });

  it("starts claude's own login, and refuses when claude is missing", async () => {
    expect(await cli(['login'])).toBe(0);
    expect(logins).toBe(1);
    expect(await cli(['login'], { status: 'missing' })).toBe(1);
    expect(logins).toBe(1);
  });
});
