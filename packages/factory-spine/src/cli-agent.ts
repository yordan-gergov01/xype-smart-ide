import { readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentName } from 'factory-pack';

import { assertSubscription } from '#spine/claude-auth.ts';
import { claudeOf, type FactoryCommand } from '#spine/cli-run.ts';
import { refuseHeld } from '#spine/cut-off-steps.ts';
import { FactoryError } from '#spine/errors.ts';
import { lstatIfAny, REMOVE_ALL } from '#spine/fs-paths.ts';
import { withNotes } from '#spine/job-base.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { printable } from '#spine/printable.ts';
import type { ProposalDraft } from '#spine/proposal-host.ts';
import type { Publishable } from '#spine/proposals.ts';
import type { PrivateFolder } from '#spine/public-text.ts';
import type { Worktrees } from '#spine/worktrees.ts';

// What the commands that run an agent outside a job share: `explore`, `retro` and `triage`.

export function needsPerson({ interactive }: FactoryCommand, name: string): void {
  if (!interactive) throw new FactoryError(`${name} needs a person at an interactive terminal`);
}

/** Refuses without a Claude subscription, or while a job is held for what all jobs share. */
export async function readyForAgent({ wiring, spine, root }: FactoryCommand): Promise<void> {
  assertSubscription(await claudeOf(wiring).auth.status(wiring.signal));
  // What an earlier step may have changed for all jobs (the stage guard) is used here too.
  await refuseHeld(new JobFolder(root), '', await spine.list());
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Deletes the folder of a look; a file somebody holds open must not cost what the look found. */
export async function removeLook(
  place: string,
  name: string,
  out: FactoryCommand['out'],
): Promise<void> {
  await rm(place, REMOVE_ALL).catch(() => {
    out(`the ${name} left ${place}, which cannot be removed; delete it by hand`);
  });
}

/** What a look that was cut off left behind: texts nobody would ever remove. */
export async function removeOldLooks(
  parent: string,
  name: string,
  out: FactoryCommand['out'],
): Promise<void> {
  for (const entry of await readdir(parent)) {
    const path = join(parent, entry);
    // A younger one may belong to a command that still runs.
    const info = await lstatIfAny(path);
    if (info === undefined || Date.now() - info.mtimeMs < DAY_MS) continue;
    await removeLook(path, name, out);
  }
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
