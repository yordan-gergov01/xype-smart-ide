import { isAbsolute } from 'node:path';

import { BOX_SERVER, BOX_TOOL, FILE_TOOLS, type StageGuard } from 'factory-pack';
import { CLAUDE } from 'xype-config';

import type { BoxServer } from '#spine/box/box.ts';
import { RunnerRefusedError } from '#spine/errors.ts';
import type { Tokens } from '#spine/run-facts.ts';
import type { ToolUse } from '#spine/tool-use.ts';

export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'dontAsk'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** One stage's agent run. The spine writes the prompt; untrusted text stays in files. */
export interface StageRun {
  readonly prompt: string;
  readonly systemPromptFile?: string;
  readonly model: string;
  readonly permissionMode: PermissionMode;
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
  readonly cwd: string;
  /** Only for agents that run commands; without it an agent has no way to run any. */
  readonly box?: BoxServer;
}

/** What a run returns: metadata only, never the agent's text. */
export interface StageResult {
  readonly sessionId: string;
  readonly claudeCodeVersion: string | null;
  readonly subtype: string;
  readonly isError: boolean;
  readonly numTurns: number;
  readonly durationMs: number;
  readonly estimatedCostUsd: number;
  /** Undefined when Claude Code did not say. */
  readonly tokens?: Tokens;
}

/** Told of every tool the agent uses, as it uses it. It must not throw. */
export type OnTool = (use: ToolUse) => void;

/** Why Anthropic's service did not answer at once. Claude Code asks again by itself. */
export const BUSY = ['rate_limit', 'overloaded', 'server_error', 'other'] as const;
export type Busy = (typeof BUSY)[number];
/** Told of every request Claude Code has to make again. It must not throw. */
export type OnBusy = (why: Busy) => void;

/** Runs one stage's agent: the user's own `claude -p`, or a fake in tests (ADR-0041). */
export interface ClaudeRunner {
  run(stage: StageRun, signal: AbortSignal, onTool?: OnTool, onBusy?: OnBusy): Promise<StageResult>;
}

function refuse(why: string): never {
  throw new RunnerRefusedError(`stage run refused: ${why}`);
}

/** A value that becomes one argv word; a leading `-` would be read as a flag. */
function word(value: string, what: string): string {
  if (value === '' || value.startsWith('-') || value.includes('\0')) {
    refuse(`${what} must not be empty or start with "-"`);
  }
  return value;
}

/** Checks a stage run before anything starts. */
export function checkStageRun(stage: StageRun): void {
  word(stage.prompt, 'the prompt');
  if (stage.prompt.length > CLAUDE.maxPrompt) refuse('the prompt is too long; put text in a file');
  word(stage.model, 'the model');
  word(stage.cwd, 'the working folder');
  if (!isAbsolute(stage.cwd)) refuse('the working folder must be an absolute path');
  if (stage.systemPromptFile !== undefined) word(stage.systemPromptFile, 'the prompt file');
  if (!PERMISSION_MODES.includes(stage.permissionMode)) refuse('unknown permission mode');
  for (const rule of [...stage.allowedTools, ...stage.disallowedTools]) word(rule, 'a tool rule');
  if (!Number.isInteger(stage.maxTurns) || stage.maxTurns < 1) refuse('maxTurns must be >= 1');
  if (!Number.isFinite(stage.maxBudgetUsd) || stage.maxBudgetUsd < 0.01) {
    refuse('maxBudgetUsd must be at least 0.01');
  }
}

/** How Claude Code says that a run used up its turns, or its budget. */
export const MAX_TURNS = 'error_max_turns';
export const MAX_BUDGET = 'error_max_budget_usd';

/** Whether a run ended because it used up its turns or its budget. */
export const usedUp = (subtype: string): boolean => subtype === MAX_TURNS || subtype === MAX_BUDGET;

/** Why a run failed. Claude refuses a model the plan does not have before it does any work. */
export function runFailure(agent: string, model: string, result: StageResult): string {
  const ended = `the ${agent} run ended with ${result.subtype}`;
  if (result.estimatedCostUsd > 0) return ended;
  return `${ended} before it did any work; if your Claude plan does not have ${model}, choose another model`;
}

const mcpConfig = ({ command, args }: BoxServer): string =>
  JSON.stringify({ mcpServers: { [BOX_SERVER]: { command, args } } });

/**
 * The arguments after the executable. Never `--bare` (hooks must run). The guard is
 * always added: only the pack's settings apply, no MCP server starts but the
 * box server, and the pack's fixed deny rules follow the stage's own (ADR-0041). The built-in
 * tools are named, so one that a later Claude Code brings is not there (ADR-0058).
 */
export function claudeArgs(stage: StageRun, guard: StageGuard): string[] {
  checkStageRun(stage);
  const args = [
    '-p',
    stage.prompt,
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    stage.model,
    '--permission-mode',
    stage.permissionMode,
    '--max-turns',
    String(stage.maxTurns),
    '--max-budget-usd',
    stage.maxBudgetUsd.toFixed(2),
    // Neither the person's settings nor the project's: a hook in them would run a program on
    // this machine over files an agent wrote.
    '--restricted',
    '--settings',
    guard.settings,
    '--strict-mcp-config',
    ...(stage.box === undefined ? [] : ['--mcp-config', mcpConfig(stage.box)]),
    '--tools',
    FILE_TOOLS.join(','),
    '--disallowedTools',
    ...stage.disallowedTools,
    ...guard.deny,
  ];
  const allowed = [...stage.allowedTools, ...(stage.box === undefined ? [] : [BOX_TOOL])];
  if (allowed.length > 0) args.push('--allowedTools', ...allowed);
  if (stage.systemPromptFile !== undefined) {
    args.push('--append-system-prompt-file', stage.systemPromptFile);
  }
  return args;
}
