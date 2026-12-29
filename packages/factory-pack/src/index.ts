// The pack's public interface (rule 03); other packages import only from here.
import { spawnSync } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PROGRAMS } from 'xype-config';

export {
  PACK_VERSION,
  defaultConfig,
  overlayFiles,
  type OverlayConfig,
  type OverlayFile,
  type StageDefaults,
} from '#pack/overlay.ts';
export { defaultRiskRules, type RiskRule } from '#pack/risk-rules.ts';
export {
  AGENT_NAMES,
  REVIEW_LENSES,
  agentDefinition,
  agentPrompt,
  type AgentConfigStage,
  type AgentDefinition,
  type AgentName,
  type ReviewLens,
} from '#pack/agents.ts';

/** Base of every error the pack raises on purpose. */
export class PackError extends Error {
  override name = 'PackError';
}

/** Absolute path of the PreToolUse hook every stage run carries; it lives outside worktrees. */
export const STAGE_GUARD_HOOK = fileURLToPath(new URL('./hooks/stage-guard.mjs', import.meta.url));

/** The policy of that hook, which the box server asks about files a command changed. */
export const STAGE_GUARD_POLICY = fileURLToPath(
  new URL('./hooks/stage-guard-policy.mjs', import.meta.url),
);

/** The built-in tools an agent can have. None runs a command. */
export const FILE_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write'] as const;
/** Claude Code's own ways to run a command on this machine: never for an agent (ADR-0058). */
export const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'] as const;
/** The spine's server that runs commands in the closed box, and its one tool. */
export const BOX_SERVER = 'box';
export const BOX_TOOL = 'mcp__box__run';

/**
 * Permission rules passed as `--disallowedTools` on every stage run, after the stage's own.
 * Path rules sit here, not in the settings: per the permissions docs a flag's `./` anchors
 * at the working folder, while in a settings source it anchors at that source (to be
 * confirmed by the owner's check). The hook checks the same ground more strictly.
 */
export const FIXED_DENY: readonly string[] = [
  ...SHELL_TOOLS,
  'Edit(./.factory/**)',
  'Edit(./**/.factory/**)',
  'Edit(./.git/**)',
  'Edit(./.claude/settings.json)',
  'Edit(./.claude/settings.local.json)',
  'Edit(./.claude/hooks/**)',
  'Edit(./.mcp.json)',
  'Edit(~/.claude/**)',
  'Read(~/.claude/**)',
  'Read(~/.claude.json)',
  'Read(~/.config/gh/**)',
  'Read(~/.git-credentials)',
  'Read(~/.netrc)',
  'Read(./**/.env)',
];

/**
 * Provider switches and endpoints a user-level settings `env` block could set. The pack
 * settings outrank user settings and set each to "", which the settings docs describe as
 * the way to override a variable (whether "" acts as unset is in the owner's check).
 * API keys are not listed: a key makes `apiKeySource` other than "none", which the runner
 * refuses, and the runner already removes them from the process environment.
 */
export const BLANKED_VARIABLES: readonly string[] = [
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_BEDROCK_BASE_URL',
  'ANTHROPIC_CUSTOM_HEADERS',
  'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_VERTEX_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_VERTEX',
];

/** What a stage run must carry: the `--settings` JSON and the fixed `--disallowedTools`. */
export interface StageGuard {
  readonly settings: string;
  readonly deny: readonly string[];
}

export interface StageGuardOptions {
  /** The stage's worktree; the hook confines reads and writes to it. Absolute. */
  readonly worktree: string;
  /** The Node executable that runs the hook. Absolute; defaults to this process's. */
  readonly node?: string;
  /** The hook to start; only tests point it elsewhere. */
  readonly hookFile?: string;
}

const verified = new Set<string>();

/**
 * Starts the hook once with a call it must deny and one it must allow. A hook that cannot
 * run is a non-blocking error in Claude Code, so a wrong interpreter (an editor's own
 * executable, an old Node) or a missing file would let every call through.
 */
function selfTest(node: string, hookFile: string, worktree: string): void {
  const key = `${node}\0${hookFile}`;
  if (verified.has(key)) return;
  const exitOf = (tool: string, input: object): number | null =>
    spawnSync(node, [hookFile, '--worktree', worktree], {
      input: JSON.stringify({ tool_name: tool, tool_input: input }),
      timeout: PROGRAMS.helloTimeoutMs,
      windowsHide: true,
    }).status;
  const denied = exitOf('Bash', { command: 'npm test' }) === 2;
  if (!denied || exitOf('Read', { file_path: join(worktree, 'README.md') }) !== 0) {
    throw new PackError('the stage guard hook does not run correctly with this Node');
  }
  verified.add(key);
}

/** Builds the guard for one stage run. */
export function stageGuard(options: StageGuardOptions): StageGuard {
  const { worktree, node = process.execPath, hookFile = STAGE_GUARD_HOOK } = options;
  if (![worktree, node, hookFile].every((p) => isAbsolute(p))) {
    throw new PackError('the stage guard needs absolute paths');
  }
  selfTest(node, hookFile, worktree);
  const settings = {
    disableAllHooks: false,
    permissions: { disableBypassPermissionsMode: 'disable' },
    hooks: {
      PreToolUse: [
        {
          matcher: '*',
          hooks: [{ type: 'command', command: node, args: [hookFile, '--worktree', worktree] }],
        },
      ],
    },
    env: {
      ...Object.fromEntries(BLANKED_VARIABLES.map((name) => [name, ''])),
      // The box's tool is there from the start: the search that finds tools later is not.
      ENABLE_TOOL_SEARCH: 'false',
    },
  };
  return { settings: JSON.stringify(settings), deny: FIXED_DENY };
}
