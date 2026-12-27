import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { agentDefinition, AGENT_NAMES, type AgentName } from 'factory-pack';

import type { StageRun } from '#spine/runner.ts';
import { writeFiles } from '#spine/testing/git-repo.ts';
import type { FakeAct } from '#spine/testing/fake-runner.ts';

/** Per agent, what each call writes as its output; `null` writes nothing. The last repeats. */
export type Answers = Partial<Record<AgentName, readonly (string | null)[]>>;

export interface FakeAgentsOptions {
  /** Files the builder writes on its n-th call (from 1); default one new source file. */
  readonly builderFiles?: (call: number) => Readonly<Record<string, string>>;
  /** Something an agent does besides its output (a stray edit, a commit), for misbehaviour tests. */
  readonly sideEffect?: (agent: AgentName, cwd: string) => Promise<void>;
}

export const SAMPLE_INTAKE =
  'DECISION: accept\n\n## Summary\n\nSample.\n\n## Project docs\n\n- `README.md`: sample\n\n## Affected areas\n\n- `src/`: sample\n\n' +
  '## Risk guess\n\nlow: sample.\n';
export const SAMPLE_QUESTIONS =
  'DECISION: needs-info\n\n## Project docs\n\n- `README.md`: silent\n\n## Questions\n\n1. Which one?\n';
export const SAMPLE_REJECT = 'DECISION: reject\n\n## Reason\n\nAlready done.\n';
export const SAMPLE_SPEC =
  '# feat: sample change\n\n## Problem\n\nSample.\n\n## Scope\n\nSample.\n\n## Out of scope\n\nThe rest.\n\n' +
  '## Acceptance criteria\n\n1. Given a, when b, then c.\n\n## Properties\n\nP1. For every x, f(f(x)) = f(x).\n\n' +
  '## Property tests\n\nNone: the sample has no library.\n\n## Open questions\n\nNone\n';

const COVERAGE =
  '\n## Coverage\n\n- C1: `src/a.test.ts`, "sample"\n- P1: `src/a.test.ts`, "sample"\n';
/** A review without findings; the coverage lines are for the tests lens. */
export const SAMPLE_PASS = `VERDICT: PASS\n${COVERAGE}\n## Findings\n\nNone\n`;
/** A review with one major finding. */
export const SAMPLE_CHANGES =
  `VERDICT: CHANGES\n${COVERAGE}\n## Findings\n\n### F1 (major): sample finding\n\n` +
  'Scenario: with a, when b, c breaks.\n';
/** The refuter's answer to `<lens> F1` for each lens. */
export const sampleAnswers = (word: 'stands' | 'refuted', ...lenses: string[]): string =>
  `VERDICT: ${word === 'refuted' ? 'PASS' : 'CHANGES'}\n\n## Answers\n\n` +
  lenses.map((lens) => `### ${lens} F1: ${word}\n\nSample reason.\n`).join('\n');

/** The verifier's check of the sample spec's one criterion. */
export const SAMPLE_CHECKS = JSON.stringify({
  checks: [
    {
      criterion: 'C1',
      title: 'sample check',
      steps: [
        { do: 'open', path: '/' },
        { do: 'see', target: { role: 'heading', name: 'Projects' } },
      ],
    },
  ],
  unchecked: [],
});

export const GOOD_ANSWERS: Required<Answers> = {
  intake: [SAMPLE_INTAKE],
  'spec-writer': [SAMPLE_SPEC],
  builder: ['Sample build notes.\n'],
  'reviewer-code': [SAMPLE_PASS],
  'reviewer-tests': [SAMPLE_PASS],
  'reviewer-security': [SAMPLE_PASS],
  'reviewer-ux': [SAMPLE_PASS],
  refuter: [sampleAnswers('refuted', 'code')],
  'risk-assessor': ['BAND: low\n\n## Reasons\n\n- sample\n'],
  verifier: [SAMPLE_CHECKS],
  explorer: ['{"visits":[],"findings":[]}'],
  retro: ['{"proposals":[]}'],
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
 * `.xype-out/`, and the builder changes files.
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
      await writeFiles(stage.cwd, files);
    }
    await options.sideEffect?.(agent, stage.cwd);
    if (text === null) return;
    await mkdir(join(stage.cwd, '.xype-out'), { recursive: true });
    await writeFile(join(stage.cwd, '.xype-out', agentDefinition(agent).output), text);
  };
  return { act, inputs };
}
