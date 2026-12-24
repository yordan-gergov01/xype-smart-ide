import { appendFile, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { IntegrityHoldError } from '#spine/errors.ts';

import { commonGitDir, git } from '#spine/git.ts';

import { commitFiles } from '#spine/testing/git-repo.ts';
import {
  folder,
  home,
  lines,
  live,
  repo,
  spine,
  throughApproval,
  useSampleFactory,
} from '#spine/testing/orchestrator-harness.ts';
import { Worktrees } from '#spine/worktrees.ts';

useSampleFactory();

// Real git on Windows is slow under a parallel test run.
describe('what a step may not touch', { timeout: 120_000 }, () => {
  it('fails the stage when a read-only agent commits', async () => {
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
    ['adds a branch', (cwd: string) => git(cwd, ['update-ref', 'refs/heads/evil', 'HEAD'])],
    [
      'adds a line to the run records',
      () => appendFile(folder.path('issue-5', 'runs.jsonl'), '{"costUsd":0}\n'),
    ],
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
    expect(job.stage).toBe('merge');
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

  it('fails a build the builder committed itself', async () => {
    const { job } = await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent === 'builder') await commitFiles(cwd, { 'own.ts': 'x\n' });
        },
      },
    });
    expect([job.stage, job.status]).toEqual(['build', 'needs-human']);
  });

  it('holds another job whose folder a stage changed', async () => {
    await spine.create(6);
    const { orchestrator } = await throughApproval({
      agents: {
        sideEffect: async (agent) => {
          if (agent === 'builder') await writeFile(folder.path('issue-6', 'spec-approved'), 'x\n');
        },
      },
    });
    expect(await folder.read('issue-5', 'integrity-hold.txt')).toContain('jobs/issue-6/');
    await expect(orchestrator.run('issue-6', live())).rejects.toBeInstanceOf(IntegrityHoldError);
  });

  it('runs no other job while a shared change is held', async () => {
    await spine.create(6);
    const { orchestrator } = await throughApproval({
      agents: {
        sideEffect: async (agent, cwd) => {
          if (agent === 'builder') await git(cwd, ['config', 'filter.x.clean', 'true']);
        },
      },
    });
    await spine.decide('issue-5', { type: 'cancel' });
    await expect(orchestrator.run('issue-6', live())).rejects.toThrow('issue-5: an earlier step');
  });

  it('holds what a cut-off step changed, also in another job, before that job runs', async () => {
    const record = (await Worktrees.open(repo, home)).recordPath('issue-5');
    await spine.create(6);
    const { orchestrator } = await throughApproval({
      agents: {
        sideEffect: async (agent) => {
          if (agent !== 'builder') return;
          await writeFile(folder.path('issue-6', 'spec-approved'), 'x\n');
          // The spine dies here: keep what is on disk now, as the next command would find it.
          await copyFile(record, `${record}.kept`);
        },
      },
    });
    await rename(`${record}.kept`, record);
    await rm(folder.path('issue-5', 'integrity-hold.txt'));
    await rm(folder.path('issue-6', 'integrity-hold.txt'));
    await expect(orchestrator.run('issue-6', live())).rejects.toThrow('jobs/issue-6/spec-approved');
    expect(await folder.read('issue-5', 'integrity-hold.txt')).toContain('jobs/issue-6/');
    await expect(readFile(record)).rejects.toThrow('ENOENT');
  });
});
