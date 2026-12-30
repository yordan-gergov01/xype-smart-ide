import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { defaultConfig } from 'factory-pack';
import { afterEach, beforeEach, expect } from 'vitest';

import { FsJobStore } from '#spine/fs-job-store.ts';
import type { BrowserChecker } from '#spine/browser-checker.ts';
import type { Clock } from '#spine/clock.ts';
import type { GateRunner } from '#spine/gate.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { Orchestrator } from '#spine/orchestrator.ts';
import type { Activity } from '#spine/activity.ts';
import { approveSpec, recordMerge, specToApprove } from '#spine/owner-decisions.ts';
import { Spine } from '#spine/spine.ts';
import { fakeAgents, type Answers, type FakeAgentsOptions } from '#spine/testing/fake-agents.ts';
import { FakeBoxes } from '#spine/testing/fake-boxes.ts';
import { FakeBrowserChecker } from '#spine/testing/fake-browser-checker.ts';
import { FakeClock } from '#spine/testing/fake-clock.ts';
import { FakeGate, type FakeScript } from '#spine/testing/fake-gate.ts';
import type { TestAccountStore } from '#spine/test-account.ts';
import { MemoryAccountStore } from '#spine/testing/memory-account-store.ts';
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

/** A fresh sample project (with `more` files), spine and job folder for each test of the file. */
export function useSampleFactory(more: () => Readonly<Record<string, string>> = () => ({})): void {
  beforeEach(async () => {
    repo = await sampleFactoryRepo({
      '.factory/agents/intake.md': 'Sample project note.\n',
      ...more(),
    });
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
  readonly gate?: readonly FakeScript[];
  readonly recording?: Recording;
  readonly host?: MemoryCodeHost;
  readonly browser?: BrowserChecker;
  readonly accounts?: TestAccountStore;
  readonly boxes?: FakeBoxes;
  readonly activity?: Activity;
  readonly clock?: Clock;
}

export async function factory(setup: Setup = {}) {
  const agents = fakeAgents(setup.answers ?? {}, setup.agents);
  const { activity } = setup;
  const runner = new FakeRunner(recordingPath(setup.recording ?? 'success'), agents.act);
  let gateCalls = 0;
  const scripts = setup.gate ?? ['pass'];
  const gate = new FakeGate(() => scripts[Math.min(gateCalls++, scripts.length - 1)] ?? 'pass');
  const host = setup.host ?? new MemoryCodeHost();
  const trees = await Worktrees.open(repo, home);
  const boxes = setup.boxes ?? new FakeBoxes();
  const withGate = (used: GateRunner): Orchestrator =>
    new Orchestrator({
      spine,
      folder,
      trees,
      runner: activity?.watched(runner) ?? runner,
      ...(activity !== undefined && { activity }),
      boxes,
      gate: used,
      browser: setup.browser ?? new FakeBrowserChecker(),
      accounts: setup.accounts ?? new MemoryAccountStore(),
      host,
      clock: setup.clock ?? new FakeClock(),
      report: (line) => lines.push(line),
    });
  return { orchestrator: withGate(gate), withGate, runner, gate, boxes, agents, trees, host };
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

/** The overlay's config with an address to verify deployed work at. */
export const verifyConfig = (
  address: string,
  more: object = {},
  verify: object = {},
): Readonly<Record<string, string>> => ({
  '.factory/config.json': JSON.stringify({
    ...defaultConfig(),
    verify: {
      address,
      model: 'claude-sonnet-5-5',
      max_turns: 30,
      max_budget_usd: 1.5,
      ...verify,
    },
    ...more,
  }),
});

/** Issue 5 merged by the person, after everything before it. */
export async function throughMerge(setup: Setup = {}) {
  const parts = await throughApproval(setup);
  return { ...parts, job: await recordMerge(spine, folder, 'issue-5') };
}

export const agentsRun = (runner: FakeRunner): string[] =>
  runner.runs.map((run) => /([a-z-]+)\.md$/.exec(run.systemPromptFile ?? '')?.[1] ?? '');
