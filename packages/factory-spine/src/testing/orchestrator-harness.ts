import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect } from 'vitest';

import { FsJobStore } from '#spine/fs-job-store.ts';
import type { GateRunner } from '#spine/gate.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import { approveSpec, specToApprove } from '#spine/owner-decisions.ts';
import { Spine } from '#spine/spine.ts';
import { fakeAgents, type Answers, type FakeAgentsOptions } from '#spine/testing/fake-agents.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate, type GateScript } from '#spine/testing/fake-gate.ts';
import { MemoryCodeHost } from '#spine/testing/memory-code-host.ts';
import { FakeRunner } from '#spine/testing/fake-runner.ts';
import { removeTestDir, sampleFactoryRepo } from '#spine/testing/git-repo.ts';
import { recordingPath, type Recording } from '#spine/testing/runner-contract.ts';
import { Worktrees } from '#spine/worktrees.ts';

export let repo: string;
export let home: string;
export let spine: Spine;
export let folder: JobFolder;
export let lines: string[];

export const live = (): AbortSignal => new AbortController().signal;

/** A fresh sample project, spine and job folder for each test of the file. */
export function useSampleFactory(): void {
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
}

export interface Setup {
  readonly answers?: Answers;
  readonly agents?: FakeAgentsOptions;
  readonly gate?: readonly GateScript[];
  readonly recording?: Recording;
  readonly host?: MemoryCodeHost;
}

export async function factory(setup: Setup = {}) {
  const agents = fakeAgents(setup.answers ?? {}, setup.agents);
  const runner = new FakeRunner(recordingPath(setup.recording ?? 'success'), agents.act);
  let gateCalls = 0;
  const scripts = setup.gate ?? ['pass'];
  const gate = new FakeGate(() => scripts[Math.min(gateCalls++, scripts.length - 1)] ?? 'pass');
  const host = setup.host ?? new MemoryCodeHost();
  const trees = await Worktrees.open(repo, home);
  const withGate = (used: GateRunner): Orchestrator =>
    new Orchestrator({
      spine,
      folder,
      trees,
      runner,
      gate: used,
      host,
      clock: new FakeClock(),
      report: (line) => lines.push(line),
    });
  return { orchestrator: withGate(gate), withGate, runner, gate, agents, trees, host };
}

/** The person approves the spec that waits. */
export async function approve(): Promise<void> {
  await approveSpec(spine, folder, 'issue-5', await specToApprove(spine, folder, 'issue-5'));
}

/** Creates issue 5 and runs it to spec approval, approves, and runs again. */
export async function throughApproval(setup: Setup = {}) {
  const parts = await factory(setup);
  await spine.create(5);
  const waiting = await parts.orchestrator.run('issue-5', live());
  expect([waiting.stage, waiting.status]).toEqual(['spec-approval', 'waiting-human']);
  await approve();
  const job = await parts.orchestrator.run('issue-5', live());
  return { ...parts, job };
}

export const agentsRun = (runner: FakeRunner): string[] =>
  runner.runs.map((run) => /([a-z-]+)\.md$/.exec(run.systemPromptFile ?? '')?.[1] ?? '');
