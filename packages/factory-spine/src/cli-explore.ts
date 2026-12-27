import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { agentPrompt } from 'factory-pack';

import { assertSubscription } from '#spine/claude-auth.ts';
import { claudeOf, planLine, type FactoryCommand } from '#spine/cli-run.ts';
import { refuseHeld } from '#spine/cut-off-steps.ts';
import { ConfigInvalidError, FactoryError } from '#spine/errors.ts';
import { ExploreState, exploreFolder } from '#spine/explore-state.ts';
import { explore, type Exploration } from '#spine/explorer.ts';
import { parseFactoryConfig, type ExploreConfig } from '#spine/factory-config.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { printable } from '#spine/printable.ts';
import type { ProposalDraft, ProposalHost } from '#spine/proposal-host.ts';
import { proposalOf } from '#spine/proposals.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** What a night would do; a person agrees to exactly this. */
interface NightPlan {
  readonly address: string;
  readonly limits: ExploreConfig;
  readonly prompt: string;
  readonly host: ProposalHost;
  /** What is kept between nights, and the consent bound to all of the above. */
  readonly state: ExploreState;
}

async function planOf({ root, wiring }: FactoryCommand): Promise<NightPlan> {
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const folder = exploreFolder(wiring.xypeHome, trees.key);
  const sha = await trees.projectHead();
  const text = await trees.readAtBase(sha, '.factory/config.json');
  const config = text === undefined ? undefined : parseFactoryConfig(text);
  const { verify, explore: limits } = config ?? {};
  if (verify === undefined || limits === undefined) {
    // Whoever takes a block or the file out ends the nights, also when it comes back.
    await new ExploreState(folder, '').take('unattended');
    if (config === undefined) throw new ConfigInvalidError('the project has none committed');
    throw new ConfigInvalidError('explore needs the blocks "verify" and "explore"');
  }
  const notes = (await trees.readAtBase(sha, '.factory/agents/explorer.md')) ?? '';
  const project = notes.trim() === '' ? '' : `\n## Project notes\n\n${notes}`;
  const prompt = `${agentPrompt('explorer')}${project}`;
  const host = await wiring.proposals(root);
  const { address } = verify;
  const all = JSON.stringify([host.name, address, limits, prompt]);
  const digest = createHash('sha256').update(all, 'utf8').digest('hex');
  const state = new ExploreState(folder, digest);
  return { address, limits, prompt, host, state };
}

function showPlan({ address, limits, host }: NightPlan, out: FactoryCommand['out']): void {
  const { maxMinutes, maxProposals } = limits;
  out('The explorer looks for problems on your Claude plan:');
  out(planLine('explore', limits, 'night'));
  out(`  time    at most ${String(maxMinutes)} minutes`);
  out(`  browser opens only ${address}, without a sign-in, and clicks and types there`);
  out('  pages   what they show goes to Claude, and parts of it into the proposals');
  out(`  issues  at most ${String(maxProposals)} on ${host.name}, without the label factory`);
}

interface Result {
  readonly drafts: readonly ProposalDraft[];
  readonly found: Exploration;
}

/** Explores and returns the issues it would create, without creating any. */
async function night(plan: NightPlan, command: FactoryCommand): Promise<Result> {
  const { wiring, out } = command;
  const { address, limits, state } = plan;
  const { runner } = claudeOf(wiring);
  const work = join(state.folder, 'work');
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await mkdir(work, { recursive: true });
  const systemPromptFile = join(state.folder, 'explorer.md');
  await writeFile(systemPromptFile, plan.prompt);
  try {
    // Before anything is paid for: without them a known problem could be proposed again.
    const known = await plan.host.known(wiring.signal);
    const deps = { runner, browser: wiring.browser, work, systemPromptFile, address, report: out };
    const found = await explore(deps, limits, known, wiring.signal);
    summary(found).forEach((line) => {
      out(line);
    });
    return { found, drafts: draftsOf(found, plan, command) };
  } finally {
    // It holds what pages showed.
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function summary({ confirmed, leftOut, turns, costUsd, failure }: Exploration): readonly string[] {
  const more = leftOut === 0 ? '' : `, ${String(leftOut)} more not tried`;
  const line =
    `explored: ${String(turns)} turns, $${costUsd.toFixed(2)} (without a run that was cut off), ` +
    `${String(confirmed.length)} new problems${more}`;
  return failure === undefined ? [line] : [line, `the night ended early: ${failure}`];
}

function draftsOf(
  { confirmed }: Exploration,
  { address }: NightPlan,
  { root, out }: FactoryCommand,
): readonly ProposalDraft[] {
  const folders = [
    [root, '.'],
    [tmpdir(), '<tmp>'],
    [homedir(), '~'],
  ] as const;
  return confirmed.flatMap((finding) => {
    const draft = proposalOf(finding, { address, folders });
    if (!('leaks' in draft)) return [draft];
    out(`a proposal was dropped: it holds ${draft.leaks.join(', ')}`);
    return [];
  });
}

/** Creates the issues one by one; the first that fails ends it, and a later night finds the rest. */
async function create(
  { host, state }: NightPlan,
  drafts: readonly ProposalDraft[],
  { out, wiring }: FactoryCommand,
  allowed: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<void> {
  for (const draft of drafts) {
    if (!(await state.holdsLock()))
      throw new FactoryError('another night ran meanwhile; explore again');
    if (!(await allowed())) throw new FactoryError('the permission was taken back meanwhile');
    out((await host.create(draft, wiring.signal)).url);
  }
}

function needsPerson({ interactive }: FactoryCommand, name: string): void {
  if (!interactive) throw new FactoryError(`${name} needs a person at an interactive terminal`);
}

/** Also ends a permission given for other settings, whichever command sees the change. */
async function ready(command: FactoryCommand): Promise<NightPlan> {
  const { wiring, spine, root } = command;
  assertSubscription(await claudeOf(wiring).auth.status(wiring.signal));
  // What an earlier step may have changed for all jobs (the stage guard) is used here too.
  await refuseHeld(new JobFolder(root), '', await spine.list());
  const plan = await planOf(command);
  await plan.state.has('unattended');
  return plan;
}

async function attended(command: FactoryCommand): Promise<number> {
  const { wiring, out } = command;
  needsPerson(command, 'explore');
  const plan = await ready(command);
  showPlan(plan, out);
  if (!(await wiring.confirm('Explore now? [y/N] '))) {
    out('Nothing ran.');
    return 0;
  }
  return plan.state.locked(async () => {
    const { drafts, found } = await night(plan, command);
    for (const { title, body } of drafts) out(`\n=== ${printable(title)}\n\n${printable(body)}\n`);
    if (drafts.length > 0) {
      const question = `Create these ${String(drafts.length)} issues on ${plan.host.name}? [y/N] `;
      if (await wiring.confirm(question)) await create(plan, drafts, command);
      else out('Nothing was created.');
    }
    if (found.answers > 0 && found.failure === undefined) await plan.state.give('watched');
    return found.failure === undefined ? 0 : 1;
  });
}

async function allow(command: FactoryCommand): Promise<number> {
  const { wiring, out } = command;
  needsPerson(command, 'allow-unattended-explore');
  const plan = await planOf(command);
  const [watched, already] = [await plan.state.has('watched'), await plan.state.has('unattended')];
  if (!watched && !already) {
    throw new FactoryError('run explore once with these settings first, and read what it proposes');
  }
  showPlan(plan, out);
  out('Without a question each time: the issues are public as soon as they are created.');
  out('A change of the repository, the address, the limits or the instructions ends this.');
  if (await wiring.confirm('Let explore-unattended create issues by itself? [y/N] ')) {
    await plan.state.give('unattended');
    out('Allowed.');
  } else {
    await plan.state.take('unattended');
    out('Not allowed.');
  }
  return 0;
}

async function unattended(command: FactoryCommand): Promise<number> {
  const plan = await ready(command);
  const allowed = (): Promise<boolean> => plan.state.has('unattended');
  if (!(await allowed())) {
    throw new FactoryError(
      'not allowed with these settings; a person runs explore, then allow-unattended-explore',
    );
  }
  return plan.state.locked(async () => {
    const { drafts, found } = await night(plan, command);
    try {
      await create(plan, drafts, command, allowed);
    } catch (error) {
      // An automation that labels issues, or a host that refuses them, needs a person first.
      await plan.state.take('unattended').catch(() => {
        command.out('The permission is still there: allow-unattended-explore takes it back.');
      });
      throw error;
    }
    return found.failure === undefined ? 0 : 1;
  });
}

const COMMANDS: ReadonlyMap<string, (command: FactoryCommand) => Promise<number>> = new Map([
  ['explore', attended],
  ['allow-unattended-explore', allow],
  ['explore-unattended', unattended],
]);

export const EXPLORE_COMMANDS: readonly string[] = [...COMMANDS.keys()];

/** The explorer's commands; undefined for any other. */
export async function exploreCommand(
  name: string,
  command: FactoryCommand,
): Promise<number | undefined> {
  return COMMANDS.get(name)?.(command);
}
