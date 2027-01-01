import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { modelSettings } from '#spine/cli-models.ts';
import type { FactoryWiring } from '#spine/cli-run.ts';
import { main } from '#spine/cli.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { modelsFile } from '#spine/model-choice.ts';
import { runFailure, type StageResult } from '#spine/runner.ts';
import { Spine } from '#spine/spine.ts';
import { fakeAgents } from '#spine/testing/fake-agents.ts';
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
import { verifyConfig } from '#spine/testing/orchestrator-harness.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';
import { Worktrees } from '#spine/worktrees.ts';

let repo: string;
let home: string;
let said: string[];
let runner: FakeRunner;
/** What a stage's shell does while it runs. */
let during: () => Promise<void>;

beforeEach(async () => {
  repo = await sampleFactoryRepo();
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  said = [];
  during = () => Promise.resolve();
  const agents = fakeAgents({});
  runner = new FakeRunner(recordingPath('success'), async (stage) => {
    await during();
    await agents.act(stage);
  });
});

afterEach(async () => {
  await removeTestDir(repo);
  await removeTestDir(home);
});

const unused = (): Promise<never> => Promise.reject(new Error('unused'));

function wiring(): FactoryWiring {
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
    confirm: () => Promise.resolve(true),
    ask: unused,
    line: unused,
    accounts: new MemoryAccountStore(),
    signal: new AbortController().signal,
    watch: new Map(),
    issues: unused,
    host: () => Promise.resolve(new MemoryCodeHost()),
    proposals: unused,
    watchEvery: 0,
  };
}

function cli(words: readonly string[], interactive = true): Promise<number> {
  const say = (text: string): void => void said.push(text);
  const clock = new FakeClock();
  return main(words, { out: say, err: say, interactive, cwd: repo, clock, wiring: wiring() });
}

const createJob = (): Promise<unknown> =>
  new Spine(new FsJobStore(repo), new FakeClock()).create(5);

const now = async (): Promise<Record<string, string>> =>
  Object.fromEntries((await modelSettings(repo, home)).map(({ step, model }) => [step, model]));

const fileOf = async (): Promise<string> =>
  modelsFile(home, (await Worktrees.open(repo, home)).key);

describe('the models a person chooses', { timeout: 60_000 }, () => {
  it('are the project’s until somebody chooses, and only for steps the project has', async () => {
    const settings = await modelSettings(repo, home);
    expect(settings.map(({ step }) => step)).toEqual([
      'intake',
      'spec',
      'tests',
      'build',
      'review',
      'review-high-risk',
      'refute',
      'risk',
      // It has limits of its own, so a project need not name it.
      'triage',
    ]);
    expect(settings.every(({ chosen, model, byDefault }) => !chosen && model === byDefault)).toBe(
      true,
    );
  });

  it('are used by the next run, and the plan the person agrees to shows them', async () => {
    await createJob();
    expect(await cli(['set-model', 'intake=claude-haiku-5-5'])).toBe(0);
    expect(await cli(['run', 'issue-5'])).toBe(0);
    expect(said.some((line) => /^ {2}intake +claude-haiku-5-5,/.test(line))).toBe(true);
    expect(runner.runs.map(({ model }) => model)).toEqual(['claude-haiku-5-5', 'claude-opus-5-6']);
  });

  it('reach a job that has begun', async () => {
    await createJob();
    await cli(['run', 'issue-5']);
    const folder = new JobFolder(repo);
    expect(await folder.read('issue-5', 'base/sha')).toBeDefined();
    await cli(['set-model', 'spec=claude-sonnet-5-6']);
    // Back to the spec, as a person may send it.
    const spine = new Spine(new FsJobStore(repo), new FakeClock());
    await spine.decide('issue-5', { type: 'spec.changes-requested' });
    await cli(['run', 'issue-5']);
    expect(runner.runs.at(-1)?.model).toBe('claude-sonnet-5-6');
  });

  it('go back to the project’s one by one or all at once, and leave no file', async () => {
    await cli(['set-model', 'all=claude-sonnet-5-6']);
    expect(new Set(Object.values(await now()))).toEqual(new Set(['claude-sonnet-5-6']));
    await cli(['set-model', 'build=default']);
    expect(await now()).toMatchObject({ build: 'claude-opus-5-6', spec: 'claude-sonnet-5-6' });
    await cli(['set-model', 'all=default']);
    expect((await modelSettings(repo, home)).some(({ chosen }) => chosen)).toBe(false);
    expect(await readdir(dirname(await fileOf()))).toEqual([]);
  });

  it('are listed with the project’s own beside them', async () => {
    await cli(['set-model', 'risk=claude-haiku-5-5']);
    said = [];
    expect(await cli(['models'])).toBe(0);
    expect(said.join('\n')).toContain('claude-sonnet-5-6            For everyday tasks');
    expect(said.find((line) => line.startsWith('  risk'))).toContain(
      "claude-haiku-5-5 (your choice; the project's is claude-opus-5-6)",
    );
  });

  it('may also be the model of a review at high risk or of the verifier', async () => {
    await removeTestDir(repo);
    repo = await sampleFactoryRepo(verifyConfig('https://test.example.com'));
    await cli(['set-model', 'review-high-risk=claude-sonnet-5-6']);
    await cli(['set-model', 'verify=claude-haiku-5-5']);
    expect(await now()).toMatchObject({
      review: 'claude-sonnet-5-6',
      'review-high-risk': 'claude-sonnet-5-6',
      verify: 'claude-haiku-5-5',
    });
  });

  it.each(['build', 'build=', 'build=--help', 'build=a b', 'nothing=claude-opus-5-6', 'a=b=c'])(
    'refuses %s and changes nothing',
    async (words) => {
      expect(await cli(['set-model', words])).toBe(1);
      expect((await modelSettings(repo, home)).some(({ chosen }) => chosen)).toBe(false);
    },
  );

  it('are a person’s to choose, and not while a job runs', async () => {
    expect(await cli(['set-model', 'all=claude-opus-5-6'], false)).toBe(1);
    await createJob();
    const folder = new JobFolder(repo);
    await folder.locked('issue-5', 'run.lock', async () => {
      expect(await cli(['set-model', 'all=claude-opus-5-6'])).toBe(1);
      expect(said.at(-1)).toContain('issue-5 is running');
    });
  });

  it('that cannot be read stop a run, and `all` puts them right', async () => {
    await createJob();
    const file = await fileOf();
    await mkdir(dirname(file), { recursive: true });
    for (const text of ['{', '[]', '{"build":"--x"}', '{"gate":"claude-opus-5-6"}']) {
      await writeFile(file, text);
      expect(await cli(['run', 'issue-5'])).toBe(1);
      expect(said.at(-1)).toContain('your model choices cannot be read');
    }
    expect(runner.runs).toEqual([]);
    expect(await cli(['set-model', 'all=default'])).toBe(0);
    expect(await cli(['run', 'issue-5'])).toBe(0);
  });

  it('hold the job when a stage changes them itself', async () => {
    await createJob();
    const file = await fileOf();
    during = async () => {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, '{"review":"claude-haiku-5-5"}');
    };
    await cli(['run', 'issue-5']);
    expect(said.join('\n')).toContain('xype/models');
    expect(
      await readFile(join(repo, '.factory/jobs/issue-5/integrity-hold.txt'), 'utf8'),
    ).toContain('xype/models');
  });
});

describe('a run claude refused', () => {
  const result = { subtype: 'success', estimatedCostUsd: 0 } as StageResult;

  it('names the model when nothing was done', () => {
    expect(runFailure('builder', 'claude-opus-9', result)).toContain(
      'does not have claude-opus-9, choose another model',
    );
    expect(runFailure('builder', 'm', { ...result, estimatedCostUsd: 0.1 })).toBe(
      'the builder run ended with success',
    );
  });
});
