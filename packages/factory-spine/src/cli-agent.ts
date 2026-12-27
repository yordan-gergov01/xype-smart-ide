import { homedir, tmpdir } from 'node:os';

import type { AgentName } from 'factory-pack';

import { assertSubscription } from '#spine/claude-auth.ts';
import { claudeOf, type FactoryCommand } from '#spine/cli-run.ts';
import { refuseHeld } from '#spine/cut-off-steps.ts';
import { FactoryError } from '#spine/errors.ts';
import { withNotes } from '#spine/job-base.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { printable } from '#spine/printable.ts';
import type { ProposalDraft } from '#spine/proposal-host.ts';
import type { Publishable } from '#spine/proposals.ts';
import type { PrivateFolder } from '#spine/public-text.ts';
import type { Worktrees } from '#spine/worktrees.ts';

// What the commands that run an agent outside a job share: `explore` and `retro`.

export function needsPerson({ interactive }: FactoryCommand, name: string): void {
  if (!interactive) throw new FactoryError(`${name} needs a person at an interactive terminal`);
}

/** Refuses without a Claude subscription, or while a job is held for what all jobs share. */
export async function readyForAgent({ wiring, spine, root }: FactoryCommand): Promise<void> {
  assertSubscription(await claudeOf(wiring).auth.status(wiring.signal));
  // What an earlier step may have changed for all jobs (the stage guard) is used here too.
  await refuseHeld(new JobFolder(root), '', await spine.list());
}

/** The agent's instructions with the project's committed notes. */
export async function agentText(trees: Worktrees, sha: string, agent: AgentName): Promise<string> {
  return withNotes(agent, await trees.readAtBase(sha, `.factory/agents/${agent}.md`));
}

export const privateFolders = ({ root, wiring }: FactoryCommand): readonly PrivateFolder[] => [
  [root, '.'],
  [wiring.xypeHome, '<xype>'],
  [tmpdir(), '<tmp>'],
  [homedir(), '~'],
];

/** The drafts that may be published; says why the others may not. */
export function withoutLeaks(
  drafts: readonly Publishable[],
  out: FactoryCommand['out'],
): readonly ProposalDraft[] {
  return drafts.flatMap((draft) => {
    if (!('leaks' in draft)) return [draft];
    out(`a proposal was dropped: it holds ${draft.leaks.join(', ')}`);
    return [];
  });
}

/** An issue as a person reads it before it exists. */
export const draftText = ({ title, body }: ProposalDraft): string =>
  `\n=== ${printable(title)}\n\n${printable(body)}\n`;
