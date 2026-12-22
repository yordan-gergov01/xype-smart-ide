import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ConfigInvalidError, IntegrityHoldError, RunnerAbortedError } from '#spine/errors.ts';
import type { GateRun } from '#spine/gate.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir, git } from '#spine/git.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import { approveSpec, specToApprove } from '#spine/owner-decisions.ts';
import { Spine } from '#spine/spine.ts';
import {
  fakeAgents,
  SAMPLE_REJECT,
  type Answers,
  type FakeAgentsOptions,
} from '#spine/testing/fake-agents.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate, type GateScript } from '#spine/testing/fake-gate.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import {
  commitFiles,
  removeTestDir,
  sampleFactoryRepo,
  sampleRepo,
} from '#spine/testing/git-repo.ts';
import { recordingPath, type Recording } from '#spine/testing/runner-contract.ts';
import { Worktrees } from '#spine/worktrees.ts';

let repo: string;
let home: string;
let spine: Spine;
let folder: JobFolder;
let lines: string[];

const live = (): AbortSignal => new AbortController().signal;

beforeEach(async () => {
  repo = await sampleFactoryRepo({ '.factory/agents/intake.md': 'Sample project note.\n' });
  home = await mkdtemp(join(tmpdir(), 'xype-home-'));
  spine = new Spine(new FsJobStore(repo), new FakeClock());
  folder = new JobFolder(repo);
  lines = [];
});

afterEach(async () => {
  await removeTestDir(repo);
  await removeTestDir(home);
});

interface Setup {
  readonly answers?: Answers;
  readonly agents?: FakeAgentsOptions;
  readonly gate?: readonly GateScript[];
  readonly recording?: Recording;
}

async function factory(setup: Setup = {}) {
  const agents = fakeAgents(setup.answers ?? {}, setup.agents);
  const runner = new FakeRunner(recordingPath(setup.recording ?? 'success'), agents.act);
  let gateCalls = 0;
  const scripts = setup.gate ?? ['pass'];
  const gate = new FakeGate(() => scripts[Math.min(gateCalls++, scripts.length - 1)] ?? 'pass');
  const trees = await Worktrees.open(repo, home);
  const orchestrator = new Orchestrator({
    spine,
    folder,
    trees,
    runner,
    gate,
    clock: new FakeClock(),
    report: (line) => lines.push(line),
  });
  return { orchestrator, runner, gate, agents, trees };
}

/** The person approves the spec that waits. */
async function approve(): Promise<void> {
  await approveSpec(spine, folder, 'issue-5', await specToApprove(spine, folder, 'issue-5'));
}

/** Creates issue 5 and runs it to spec approval, approves, and runs again. */
async function throughApproval(setup: Setup = {}) {
  const parts = await factory(setup);
  await spine.create(5);
  const waiting = await parts.orchestrator.run('issue-5', live());
  expect([waiting.stage, waiting.status]).toEqual(['spec-approval', 'waiting-human']);
  await approve();
  const job = await parts.orchestrator.run('issue-5', live());
  return { ...parts, job };
}

const agentsRun = (runner: FakeRunner): string[] =>
  runner.runs.map((run) => /([a-z-]+)\.md$/.exec(run.systemPromptFile ?? '')?.[1] ?? '');

// Real git on Windows is slow under a parallel test run.
describe('Orchestrator', { timeout: 60_000 }, () => {
  it('walks a job through every stage to the pr stage with the fake runner', async () => {
    const { job, runner, gate } = await throughApproval();
    expect([job.stage, job.status, job.ruleBand, job.riskBand]).toEqual([
      'pr',
      'active',
      'low',
      'low',
    ]);
    expect(agentsRun(runner)).toEqual([
      'intake',
      'spec-writer',
      'builder',
      'reviewer-code',
      'reviewer-tests',
      'risk-assessor',
    ]);
    expect(gate.runs).toHaveLength(1);
    expect(gate.runs[0]?.checksFile).toBe(folder.path('issue-5', 'base/checks.sh'));
    for (const name of ['intake.md', 'spec.md', 'build.md', 'round-1/review-code.md', 'risk.md']) {
      expect(await folder.read('issue-5', name)).toBeDefined();
    }
    const runs = (await folder.read('issue-5', 'runs.jsonl'))?.trim().split('\n') ?? [];
    expect(runs).toHaveLength(6);
    expect(JSON.parse(runs[0] ?? '{}')).toMatchObject({ agent: 'intake', costUsd: 0.0123 });
    expect(lines.some((l) => l.includes('arrives in slice 4.5'))).toBe(true);
  });

  it('gives reviewers and the risk assessor the diff against the base', async () => {
    const { agents } = await throughApproval();
    expect(agents.inputs.get('reviewer-code')?.[0]).toEqual([
      'build.md',
      'changes.diff',
      'spec.md',
    ]);
    expect(agents.inputs.get('risk-assessor')?.[0]).toContain('changes.diff');
  });

  it('fails the stage when a read-only agent commits or the builder leaves files behind', async () => {
    const commits = await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent === 'reviewer-code') await commitFiles(cwd, { 'sneaky.ts': 'x\n' });
        },
      },
    });
    expect([commits.job.stage, commits.job.status]).toEqual(['review', 'needs-human']);
  });

  it.each([
    ['moves master', (cwd: string) => git(cwd, ['update-ref', 'refs/heads/master', 'HEAD'])],
    [
      'plants a git hook',
      async () => {
        const common = await commonGitDir(repo);
        await mkdir(join(common, 'hooks'), { recursive: true });
        await writeFile(join(common, 'hooks', 'pre-push'), '#!/bin/sh\n');
      },
    ],
    [
      'rewrites the base checks.sh',
      () => writeFile(folder.path('issue-5', 'base/checks.sh'), 'exit 0\n'),
    ],
    ['edits the approved spec', () => writeFile(folder.path('issue-5', 'spec.md'), '# Other\n')],
  ])('fails the stage when the builder %s', async (_what, change) => {
    const { job } = await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent === 'builder') await change(cwd);
        },
      },
    });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
    expect(lines.some((l) => l.includes('changed outside the job'))).toBe(true);
  });

  it('does not mistake git housekeeping for tampering', async () => {
    const { job } = await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent === 'builder') await git(cwd, ['gc', '-q']);
        },
      },
    });
    expect(job.stage).toBe('pr');
  });

  it('holds the job after a change outside it until a person clears the hold', async () => {
    const { orchestrator, job } = await throughApproval({
      agents: {
        sideEffect: async (agent) => {
          if (agent === 'builder') await writeFile(folder.path('issue-5', 'spec.md'), '# x\n');
        },
      },
    });
    expect(job.status).toBe('needs-human');
    expect(await folder.read('issue-5', 'integrity-hold.txt')).toContain('jobs/issue-5/spec.md');
    await spine.decide('issue-5', { type: 'resume' });
    await expect(orchestrator.run('issue-5', live())).rejects.toBeInstanceOf(IntegrityHoldError);
  });

  it('fails the gate when the checks change the git config', async () => {
    const parts = await factory();
    const gate = {
      run: async (run: GateRun, signal: AbortSignal) => {
        const common = await commonGitDir(repo);
        await writeFile(
          join(common, 'config'),
          `${await readFile(join(common, 'config'), 'utf8')}\n[x]\n`,
        );
        return parts.gate.run(run, signal);
      },
    };
    const orchestrator = new Orchestrator({
      spine,
      folder,
      trees: parts.trees,
      runner: parts.runner,
      gate,
      clock: new FakeClock(),
      report: (line) => lines.push(line),
    });
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    await approve();
    const job = await orchestrator.run('issue-5', live());
    expect([job.stage, job.status]).toEqual(['gate', 'needs-human']);
    expect(lines.some((l) => l.includes('git config or the worktree link changed'))).toBe(true);
  });

  it('stops before the stage it is told to', async () => {
    const parts = await factory();
    const orchestrator = new Orchestrator({
      spine,
      folder,
      trees: parts.trees,
      runner: parts.runner,
      gate: parts.gate,
      clock: new FakeClock(),
      report: (line) => lines.push(line),
      stopBefore: 'build',
    });
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    await approve();
    const job = await orchestrator.run('issue-5', live());
    expect([job.stage, job.status]).toEqual(['build', 'active']);
    expect(lines.at(-1)).toMatch(/real runs stop here until slice 4\.3/);
  });

  it('fails a build that leaves uncommitted files', async () => {
    const { job } = await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent === 'builder') await writeFile(join(cwd, 'left.ts'), 'x\n');
        },
      },
    });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
  });

  /** Runs issue-5 with a first agent that does `before`, answers, then stops the run. */
  async function stoppedRun(before?: () => Promise<void>): Promise<void> {
    const stop = new AbortController();
    const runner = new FakeRunner(recordingPath('success'), async (stage) => {
      await before?.();
      await fakeAgents({}).act(stage);
      stop.abort();
    });
    const orchestrator = new Orchestrator({
      spine,
      folder,
      trees: await Worktrees.open(repo, home),
      runner,
      gate: new FakeGate('pass'),
      clock: new FakeClock(),
      report: (line) => lines.push(line),
    });
    await spine.create(5);
    await expect(orchestrator.run('issue-5', stop.signal)).rejects.toBeInstanceOf(
      RunnerAbortedError,
    );
  }

  it('treats a stop that ends claude normally as a stop, not a result', async () => {
    await stoppedRun();
    expect((await spine.get('issue-5')).history).toEqual([]);
  });

  it('holds the job when a stopped stage already changed something outside it', async () => {
    await stoppedRun(() => writeFile(folder.path('issue-5', 'spec.md'), '# planted\n'));
    expect(await folder.read('issue-5', 'integrity-hold.txt')).toContain('jobs/issue-5/spec.md');
  });

  it('runs agents in the worktree with the config limits and the appended project prompt', async () => {
    const { runner, trees } = await throughApproval();
    const [intake, , builder] = runner.runs;
    const base = (await folder.read('issue-5', 'base/sha'))?.trim() ?? '';
    const tree = await trees.ensure('issue-5', base);
    expect(intake).toMatchObject({ cwd: tree.path, model: 'claude-fable-5-2', maxTurns: 20 });
    expect(intake?.permissionMode).toBe('dontAsk');
    expect(builder).toMatchObject({ model: 'claude-opus-5-5', permissionMode: 'acceptEdits' });
    const prompt = await readFile(intake?.systemPromptFile ?? '', 'utf8');
    expect(prompt).toMatch(/^# Intake agent/);
    expect(prompt).toContain('Sample project note.');
    expect(await lstatIfAny(join(tree.path, '.xype-out'))).toBeUndefined();
  });

  it('reviews a high-risk change with every lens on the strong model and keeps the band', async () => {
    const { job, runner } = await throughApproval({
      agents: { builderFiles: () => ({ '.github/workflows/sample.yml': 'on: push\n' }) },
    });
    expect([job.ruleBand, job.riskBand]).toEqual(['high', 'high']);
    const reviewers = runner.runs.filter((r) => r.systemPromptFile?.includes('reviewer-'));
    expect(reviewers).toHaveLength(4);
    expect(reviewers.every((r) => r.model === 'claude-opus-5-5')).toBe(true);
    expect(await folder.read('issue-5', 'rule-band.md')).toMatch(/^BAND: high/);
  });

  it('sends a failed gate back to build with its log', async () => {
    const { job, gate, agents } = await throughApproval({ gate: ['fail', 'pass'] });
    expect(agents.inputs.get('builder')).toEqual([['spec.md'], ['gate.log', 'spec.md']]);
    expect(job.stage).toBe('pr');
    expect(gate.runs).toHaveLength(2);
    expect(job.history.filter((h) => h.event === 'gate.failed')).toHaveLength(1);
  });

  it('needs a person after three failed gates in a row', async () => {
    const again = await throughApproval({ gate: ['fail'] });
    expect([again.job.stage, again.job.status]).toEqual(['gate', 'needs-human']);
    expect(again.gate.runs).toHaveLength(3);
    expect(await folder.read('issue-5', 'gate.log')).toContain('MARK-FAIL');
  });

  it('sends upheld review changes back to build and needs a person after round two', async () => {
    const changes = {
      'reviewer-code': ['VERDICT: CHANGES\n\nA finding.\n'],
      refuter: ['VERDICT: CHANGES\n'],
    };
    const { job, runner, agents } = await throughApproval({ answers: changes });
    expect(agents.inputs.get('builder')?.[1]).toEqual([
      'review',
      'review/refute.md',
      'review/review-code.md',
      'review/review-tests.md',
      'spec.md',
    ]);
    expect([job.stage, job.status, job.reviewRound]).toEqual(['review', 'needs-human', 2]);
    expect(agentsRun(runner).filter((a) => a === 'builder')).toHaveLength(2);
    expect(await folder.read('issue-5', 'round-2/refute.md')).toMatch(/^VERDICT: CHANGES/);
    const refuter = agents.inputs.get('refuter') ?? [];
    expect(refuter.flat()).not.toContain('review/refute.md');
    expect(refuter[0]).toContain('changes.diff');
  });

  it('passes a review whose findings the refuter refutes', async () => {
    const { job } = await throughApproval({
      answers: { 'reviewer-tests': ['VERDICT: CHANGES\n'], refuter: ['VERDICT: PASS\n'] },
    });
    expect(job.stage).toBe('pr');
  });

  it('raises a lower assessed band to the rule band', async () => {
    const { job } = await throughApproval({
      answers: { 'risk-assessor': ['BAND: low\n'] },
      agents: { builderFiles: () => ({ 'package.json': '{}\n' }) },
    });
    expect([job.ruleBand, job.riskBand]).toEqual(['medium', 'medium']);
  });

  it.each([
    ['a missing output', [null]],
    ['a wrong first line', ['I think we should accept.\n']],
  ])('fails the stage on %s and moves the job nowhere else', async (_what, intake) => {
    const { orchestrator } = await factory({ answers: { intake } });
    await spine.create(5);
    const job = await orchestrator.run('issue-5', live());
    expect([job.stage, job.status]).toEqual(['intake', 'needs-human']);
    expect(lines.some((l) => l.includes('failed'))).toBe(true);
  });

  it('fails a build without a commit', async () => {
    const { job } = await throughApproval({ agents: { builderFiles: () => ({}) } });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
  });

  it('removes the worktree of a rejected job', async () => {
    const { orchestrator } = await factory({ answers: { intake: [SAMPLE_REJECT] } });
    await spine.create(5);
    const job = await orchestrator.run('issue-5', live());
    expect(job.status).toBe('rejected');
    const [project] = await readdir(join(home, 'worktrees'));
    expect(await lstatIfAny(join(home, 'worktrees', project ?? '', 'issue-5'))).toBeUndefined();
  });

  it('leaves a stopped job active at its stage and releases the run', async () => {
    const { orchestrator } = await factory({ recording: 'slow' });
    await spine.create(5);
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 200);
    await expect(orchestrator.run('issue-5', stop.signal)).rejects.toBeInstanceOf(
      RunnerAbortedError,
    );
    const job = await spine.get('issue-5');
    expect([job.stage, job.status]).toEqual(['intake', 'active']);
    expect(await folder.read('issue-5', 'run.lock')).toBeUndefined();
  });

  it('refuses to start when the base commit has no committed overlay', async () => {
    const bare = await sampleRepo({ 'README.md': 'sample\n' });
    try {
      const orchestrator = new Orchestrator({
        spine: new Spine(new FsJobStore(bare), new FakeClock()),
        folder: new JobFolder(bare),
        trees: await Worktrees.open(bare, home),
        runner: new FakeRunner(recordingPath('success')),
        gate: new FakeGate('pass'),
        clock: new FakeClock(),
        report: (line) => lines.push(line),
      });
      await new Spine(new FsJobStore(bare), new FakeClock()).create(5);
      await expect(orchestrator.run('issue-5', live())).rejects.toBeInstanceOf(ConfigInvalidError);
    } finally {
      await removeTestDir(bare);
    }
  });

  it('runs nothing for a job that waits for a person', async () => {
    const { orchestrator, runner } = await factory();
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    await orchestrator.run('issue-5', live());
    expect(runner.runs).toHaveLength(2);
  });
});
