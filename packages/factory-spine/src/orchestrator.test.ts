import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { AGENT_NAMES } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { FactoryError, RunnerAbortedError } from '#spine/errors.ts';
import type { GateRun } from '#spine/gate.ts';
import { FsJobStore } from '#spine/fs-job-store.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { commonGitDir } from '#spine/git.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import { Spine } from '#spine/spine.ts';
import { fakeAgents, SAMPLE_REJECT } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate } from '#spine/testing/fake-gate.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { commitFiles, removeTestDir, sampleRepo } from '#spine/testing/git-repo.ts';
import { recordingPath } from '#spine/testing/runner-contract.ts';
import { Worktrees } from '#spine/worktrees.ts';
import {
  agentsRun,
  approve,
  factory,
  folder,
  home,
  lines,
  live,
  repo,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';

useSampleFactory();

// Real git on Windows is slow under a parallel test run.
describe('Orchestrator', { timeout: 120_000 }, () => {
  it('walks a job through every stage to a pull request with the fake runner', async () => {
    const { job, runner, gate } = await throughApproval();
    expect([job.stage, job.status, job.ruleBand, job.riskBand]).toEqual([
      'merge',
      'waiting-human',
      'low',
      'low',
    ]);
    expect(agentsRun(runner)).toEqual([
      'intake',
      'spec-writer',
      'test-writer',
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
    // Seven agents and the checks, each with a line when it began and one at its end.
    expect(runs).toHaveLength(16);
    expect(JSON.parse(runs[0] ?? '{}')).toMatchObject({ agent: 'intake', began: true });
    expect(JSON.parse(runs[1] ?? '{}')).toMatchObject({ agent: 'intake', costUsd: 0.0123 });
    expect(lines.some((l) => l.includes('read the pull request, then merge issue-5'))).toBe(true);
  });

  it('gives every agent the documentation of the project it works in', async () => {
    const seen = new Map<string, string>();
    await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          seen.set(agent, await readFile(join(cwd, '.xype-in', 'project-docs.md'), 'utf8'));
        },
      },
    });
    const others = [
      'refuter',
      'reviewer-security',
      'reviewer-ux',
      'verifier',
      'explorer',
      'retro',
      'triage',
    ];
    expect([...seen.keys()].sort()).toEqual(
      AGENT_NAMES.filter((name) => !others.includes(name)).sort(),
    );
    for (const list of seen.values()) expect(list).toContain('- `README.md`');
  });

  it('gives reviewers and the risk assessor the diff against the base', async () => {
    const { agents } = await throughApproval();
    expect(agents.inputs.get('reviewer-code')?.[0]).toEqual([
      'build.md',
      'changed-files.txt',
      'changes.diff',
      'project-docs.md',
      'spec.md',
    ]);
    expect(agents.inputs.get('risk-assessor')?.[0]).toContain('changes.diff');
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
    const orchestrator = parts.withGate(gate);
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    await approve();
    const job = await orchestrator.run('issue-5', live());
    expect([job.stage, job.status]).toEqual(['gate', 'needs-human']);
    expect(lines.some((l) => l.includes('git config or the worktree link changed'))).toBe(true);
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
      host: new MemoryCodeHost(),
      spine,
      folder,
      trees: await Worktrees.open(repo, home),
      runner,
      boxes: new FakeBoxes(),
      gate: new FakeGate('pass'),
      browser: new FakeBrowserChecker(),
      accounts: new MemoryAccountStore(),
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
    expect(intake).toMatchObject({ cwd: tree.path, model: 'claude-sonnet-5-6', maxTurns: 30 });
    expect(intake?.permissionMode).toBe('dontAsk');
    expect(builder).toMatchObject({ model: 'claude-opus-5-6', permissionMode: 'acceptEdits' });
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
    expect(reviewers.every((r) => r.model === 'claude-opus-5-6')).toBe(true);
    expect(await folder.read('issue-5', 'rule-band.md')).toMatch(/^BAND: high/);
  });

  it('sends a failed gate back to build with its log', async () => {
    const { job, gate, agents } = await throughApproval({ gate: ['fail', 'pass'] });
    expect(agents.inputs.get('builder')).toEqual([
      ['project-docs.md', 'spec.md', 'tests.md'],
      ['gate.log', 'project-docs.md', 'spec.md', 'tests.md'],
    ]);
    expect(job.stage).toBe('merge');
    expect(gate.runs).toHaveLength(2);
    expect(job.history.filter((h) => h.event === 'gate.failed')).toHaveLength(1);
    // The next run of the checks replaces gate.log; why they failed stays.
    expect(await folder.read('issue-5', 'gate.log')).not.toContain('MARK-FAIL');
    expect(await folder.read('issue-5', 'gate-failed.log')).toContain('MARK-FAIL');
  });

  it('needs a person when a build changed nothing about the failed checks', async () => {
    const again = await throughApproval({ gate: ['fail'] });
    expect([again.job.stage, again.job.status]).toEqual(['gate', 'needs-human']);
    expect(again.gate.runs).toHaveLength(2);
    expect(await folder.read('issue-5', 'gate.log')).toContain('MARK-FAIL');
  });

  it('raises a lower assessed band to the rule band', async () => {
    const { job } = await throughApproval({
      agents: { builderFiles: () => ({ 'package.json': '{}\n' }) },
    });
    expect([job.ruleBand, job.riskBand]).toEqual(['medium', 'medium']);
  });

  it('raises the band and names the file when many others use what changed', async () => {
    const users = Array.from({ length: 10 }, (_, i) => [
      `src/user-${String(i)}.ts`,
      "import { shared } from './shared.ts';\n",
    ]);
    await commitFiles(repo, {
      'src/shared.ts': 'export const shared = 1;\n',
      ...(Object.fromEntries(users) as Record<string, string>),
    });
    const { job, agents, host } = await throughApproval({
      agents: {
        // The build cannot make its own reach look smaller.
        builderFiles: () => ({
          'src/shared.ts': 'export const shared = 2;\n',
          'src/user-0.ts': 'export {};\n',
        }),
      },
    });
    expect([job.stage, job.ruleBand, job.riskBand]).toEqual(['merge', 'medium', 'medium']);
    expect(agents.inputs.get('reviewer-security')).toHaveLength(1);
    expect(agents.inputs.get('risk-assessor')?.[0]).toContain('read-first.md');
    expect(await folder.read('issue-5', 'rule-band.md')).toBe(
      'BAND: medium\n\nRules: a changed file many others use\n\n' +
        'Reach: the most used changed file is used by 10 other files\n',
    );
    expect(host.pulls[0]?.body).toContain(
      '## Read first\n\nThe spine lists the changed files with a risk rule of their own',
    );
    expect(host.pulls[0]?.body).toContain(
      '- src/shared.ts: used by 10 files; what it offers them changed',
    );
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
        host: new MemoryCodeHost(),
        spine: new Spine(new FsJobStore(bare), new FakeClock()),
        folder: new JobFolder(bare),
        trees: await Worktrees.open(bare, home),
        runner: new FakeRunner(recordingPath('success')),
        boxes: new FakeBoxes(),
        gate: new FakeGate('pass'),
        browser: new FakeBrowserChecker(),
        accounts: new MemoryAccountStore(),
        clock: new FakeClock(),
        report: (line) => lines.push(line),
      });
      await new Spine(new FsJobStore(bare), new FakeClock()).create(5);
      await expect(orchestrator.run('issue-5', live())).rejects.toBeInstanceOf(FactoryError);
    } finally {
      await removeTestDir(bare);
    }
  });

  it('pays for no agent when the job began before the project had a box', async () => {
    const { orchestrator, runner } = await factory();
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    const before = runner.runs.length;
    await spine.decide('issue-5', { type: 'spec.approved' });
    await rm(folder.path('issue-5', 'base/box.json'));
    await expect(orchestrator.preview('issue-5')).rejects.toThrow('closed box');
    await expect(orchestrator.run('issue-5', live())).rejects.toThrow('closed box');
    expect(runner.runs).toHaveLength(before);
  });

  it('runs nothing for a job that waits for a person', async () => {
    const { orchestrator, runner } = await factory();
    await spine.create(5);
    await orchestrator.run('issue-5', live());
    await orchestrator.run('issue-5', live());
    expect(runner.runs).toHaveLength(2);
  });
});
