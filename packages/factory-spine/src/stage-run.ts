import { agentDefinition, type AgentName } from 'factory-pack';

import { limitsFor } from '#spine/factory-config.ts';
import type { JobBase } from '#spine/job-base.ts';
import type { Job } from '#spine/job.ts';
import type { StageRun } from '#spine/runner.ts';
import type { Worktree } from '#spine/worktrees.ts';

/** How a job's agent is started: its rights from the pack, its model and limits from the config. */
export function stageRunOf(
  { job, base, tree }: { readonly job: Job; readonly base: JobBase; readonly tree: Worktree },
  name: AgentName,
  systemPromptFile: string,
): StageRun {
  const { stage, output, permissionMode, allowedTools, disallowedTools } = agentDefinition(name);
  const limits = limitsFor(base.config, stage);
  const strong = stage === 'review' && job.ruleBand === 'high';
  return {
    prompt:
      `You are the ${name} agent of the XYPE factory for ${job.id}. Follow the appended ` +
      `system prompt. Your inputs are in .xype-in/; write .xype-out/${output}.`,
    systemPromptFile,
    model: strong ? (limits.modelHighRisk ?? limits.model) : limits.model,
    permissionMode,
    allowedTools,
    disallowedTools,
    maxTurns: limits.maxTurns,
    maxBudgetUsd: limits.maxBudgetUsd,
    cwd: tree.path,
  };
}
