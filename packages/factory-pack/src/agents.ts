import { readFileSync } from 'node:fs';

/** The `.factory/config.json` stage (or its `verify`, `explore`, `retro` or `triage` block) whose model and limits an agent runs with. */
export type AgentConfigStage =
  | 'intake'
  | 'spec'
  | 'tests'
  | 'build'
  | 'review'
  | 'refute'
  | 'risk'
  | 'verify'
  | 'explore'
  | 'retro'
  | 'triage';

export const REVIEW_LENSES = ['code', 'tests', 'security', 'ux'] as const;
export type ReviewLens = (typeof REVIEW_LENSES)[number];

export const AGENT_NAMES = [
  'intake',
  'spec-writer',
  'test-writer',
  'builder',
  'reviewer-code',
  'reviewer-tests',
  'reviewer-security',
  'reviewer-ux',
  'refuter',
  'risk-assessor',
  'verifier',
  'explorer',
  'retro',
  'triage',
] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

/** How one agent runs. The spine adds the stage guard's fixed deny rules to every run. */
export interface AgentDefinition {
  readonly name: AgentName;
  readonly stage: AgentConfigStage;
  readonly permissionMode: 'acceptEdits' | 'dontAsk';
  readonly allowedTools: readonly string[];
  /**
   * Tools refused outright, whatever the user's own settings allow: in `dontAsk` mode a
   * user-level allow rule would otherwise reach a read-only agent too.
   */
  readonly disallowedTools: readonly string[];
  /** The one file the agent writes in `.xype-out/`. */
  readonly output: string;
}

/** Agents that only read the worktree and write their one file; nothing else is allowed. */
const READ_ONLY = ['Read', 'Grep', 'Glob', 'Write(./.xype-out/**)', 'Edit(./.xype-out/**)'];
const NO_WEB = ['WebFetch', 'WebSearch', 'Task', 'NotebookEdit'];
/**
 * The test writer and the builder edit files, which the stage guard holds to their worktree, and
 * run commands in a closed box (ADR-0058). They have no shell, no web and no subagents, and
 * the spine commits what they leave.
 */
const WRITER = ['Read', 'Grep', 'Glob', 'Edit', 'Write'];

function readOnly(name: AgentName, stage: AgentConfigStage, output: string): AgentDefinition {
  return {
    name,
    stage,
    permissionMode: 'dontAsk',
    allowedTools: READ_ONLY,
    disallowedTools: NO_WEB,
    output,
  };
}

function writer(name: AgentName, stage: AgentConfigStage, output: string): AgentDefinition {
  return {
    name,
    stage,
    permissionMode: 'acceptEdits',
    allowedTools: WRITER,
    disallowedTools: NO_WEB,
    output,
  };
}

const AGENTS: Readonly<Record<AgentName, AgentDefinition>> = {
  intake: readOnly('intake', 'intake', 'intake.md'),
  'spec-writer': readOnly('spec-writer', 'spec', 'spec.md'),
  'test-writer': writer('test-writer', 'tests', 'tests.md'),
  builder: writer('builder', 'build', 'build.md'),
  'reviewer-code': readOnly('reviewer-code', 'review', 'review-code.md'),
  'reviewer-tests': readOnly('reviewer-tests', 'review', 'review-tests.md'),
  'reviewer-security': readOnly('reviewer-security', 'review', 'review-security.md'),
  'reviewer-ux': readOnly('reviewer-ux', 'review', 'review-ux.md'),
  refuter: readOnly('refuter', 'refute', 'refute.md'),
  'risk-assessor': readOnly('risk-assessor', 'risk', 'risk.md'),
  // It writes the checks and never sees a browser: the spine's own program runs them.
  verifier: readOnly('verifier', 'verify', 'checks.json'),
  // It works in an empty folder and reads pages only as text the spine hands it.
  explorer: readOnly('explorer', 'explore', 'explore.json'),
  // The same for the records of finished jobs.
  retro: readOnly('retro', 'retro', 'retro.json'),
  // It reads what anyone may have written, next to a copy of the last commit.
  triage: readOnly('triage', 'triage', 'triage.json'),
};

export function agentDefinition(name: AgentName): AgentDefinition {
  return AGENTS[name];
}

/**
 * The pack's prompt for an agent, with what every agent of a job does first: read the project's
 * documentation. A project's overlay text is appended after it.
 */
export function agentPrompt(name: AgentName): string {
  const text = (file: string): string =>
    readFileSync(new URL(`./agents/${file}.md`, import.meta.url), 'utf8');
  // These two work outside the project and get no list of its files.
  return name === 'explorer' || name === 'retro'
    ? text(name)
    : `${text(name)}${text('shared/project-docs')}`;
}
