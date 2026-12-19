import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { agentDefinition, AGENT_NAMES, type AgentName } from 'factory-pack';

import type { StageRun } from '#spine/runner.ts';
import { commitFiles } from '#spine/testing/git-repo.ts';
import type { FakeAct } from '#spine/testing/fake-runner.ts';

/** Per agent, what each call writes as its output; `null` writes nothing. The last repeats. */
export type Answers = Partial<Record<AgentName, readonly (string | null)[]>>;

export interface FakeAgentsOptions {
  /** Files the builder commits on its n-th call (from 1); default one new source file. */
  readonly builderFiles?: (call: number) => Readonly<Record<string, string>>;
  /** Something an agent does besides its output (a stray edit, a commit), for misbehaviour tests. */
  readonly sideEffect?: (agent: AgentName, cwd: string) => Promise<void>;
}

export const GOOD_ANSWERS: Required<Answers> = {
  intake: ['DECISION: accept\n\nSample intake.\n'],
  'spec-writer': ['# Sample spec\n\n## Acceptance criteria\n\n1. Works.\n'],
  builder: ['Sample build notes.\n'],
  'reviewer-code': ['VERDICT: PASS\n'],
  'reviewer-tests': ['VERDICT: PASS\n'],
  'reviewer-security': ['VERDICT: PASS\n'],
  'reviewer-ux': ['VERDICT: PASS\n'],
  refuter: ['VERDICT: PASS\n'],
  'risk-assessor': ['BAND: low\n\nSample reasons.\n'],
};

function agentOf(stage: StageRun): AgentName {
  const name = basename(stage.systemPromptFile ?? '', '.md');
  const agent = AGENT_NAMES.find((known) => known === name);
  if (agent === undefined) throw new Error(`no fake agent for ${name}`);
  return agent;
}

export interface FakeAgents {
  readonly act: FakeAct;
  /** Per agent, the `.xype-in/` files each call found, sorted. */
  readonly inputs: Map<AgentName, string[][]>;
}

/**
 * Agents played in the worktree: each notes its inputs, writes its scripted output into
 * `.xype-out/`, and the builder commits.
 */
export function fakeAgents(answers: Answers, options: FakeAgentsOptions = {}): FakeAgents {
  const inputs = new Map<AgentName, string[][]>();
  const act: FakeAct = async (stage) => {
    const agent = agentOf(stage);
    const found = await readdir(join(stage.cwd, '.xype-in'), { recursive: true });
    const seen = [...(inputs.get(agent) ?? []), found.map((f) => f.replaceAll('\\', '/')).sort()];
    inputs.set(agent, seen);
    const call = seen.length;
    const list = answers[agent] ?? GOOD_ANSWERS[agent];
    const text = list[Math.min(call, list.length) - 1] ?? null;
    if (agent === 'builder') {
      const files = options.builderFiles?.(call) ?? { [`src/change-${String(call)}.ts`]: 'x\n' };
      if (Object.keys(files).length > 0) await commitFiles(stage.cwd, files);
    }
    await options.sideEffect?.(agent, stage.cwd);
    if (text === null) return;
    await mkdir(join(stage.cwd, '.xype-out'), { recursive: true });
    await writeFile(join(stage.cwd, '.xype-out', agentDefinition(agent).output), text);
  };
  return { act, inputs };
}
