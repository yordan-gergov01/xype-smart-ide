import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  agentText,
  draftText,
  needsPerson,
  privateFolders,
  readyForAgent,
  withoutLeaks,
} from '#spine/cli-agent.ts';
import { claudeOf, planLine, type FactoryCommand } from '#spine/cli-run.ts';
import { jobRecords, leftText, scoresText } from '#spine/cli-scores.ts';
import { ConfigInvalidError, FactoryError } from '#spine/errors.ts';
import { choicesFor } from '#spine/cli-models.ts';
import { withChoices } from '#spine/model-choice.ts';
import { parseFactoryConfig, type RetroConfig } from '#spine/factory-config.ts';
import { lstatIfAny } from '#spine/fs-paths.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { ofKind, type ProposalDraft, type ProposalHost } from '#spine/proposal-host.ts';
import { OVERLAY_FILES, retroDraft } from '#spine/retro-docs.ts';
import { jobInputs, readable } from '#spine/retro-records.ts';
import { retro, type Retro } from '#spine/retro.ts';
import { scoresOf } from '#spine/scores.ts';
import { MIN_JOBS, signalsOf, SIGNALS, type SignalJobs } from '#spine/signals.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** The newest jobs only: what an old setting did says nothing about the one of today. */
const LAST_JOBS = 20;

/** What the retro would do; a person agrees to exactly this. */
interface RetroPlan {
  readonly limits: RetroConfig;
  readonly prompt: string;
  readonly address: string | undefined;
  readonly signals: SignalJobs;
  readonly jobs: number;
  /** Jobs among them that nobody can count. */
  readonly left: readonly string[];
  readonly inputs: Readonly<Record<string, string>>;
}

/** The committed settings of the factory, as the agent reads them. */
async function overlayInputs(
  trees: Worktrees,
  sha: string,
): Promise<Readonly<Record<string, string>>> {
  const inputs: Record<string, string> = {};
  for (const file of OVERLAY_FILES) {
    const text = await trees.readAtBase(sha, `.factory/${file}`);
    if (text !== undefined) inputs[`overlay/${file.replace('/', '-')}`] = readable(text);
  }
  return inputs;
}

async function planOf({ root, spine, wiring }: FactoryCommand): Promise<RetroPlan> {
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const sha = await trees.projectHead();
  const text = await trees.readAtBase(sha, '.factory/config.json');
  if (text === undefined) throw new ConfigInvalidError('the project has none committed');
  const choices = await choicesFor(trees, wiring.xypeHome);
  const { retro: limits, verify } = withChoices(parseFactoryConfig(text), choices);
  if (limits === undefined) throw new ConfigInvalidError('retro needs the block "retro"');
  const folder = new JobFolder(root);
  const jobs = (await spine.list()).slice(-LAST_JOBS);
  const { records, left } = await jobRecords(folder, jobs);
  const signals = signalsOf(records);
  return {
    limits,
    prompt: await agentText(trees, sha, 'retro'),
    address: verify?.address,
    signals,
    jobs: records.length,
    left: leftText(left),
    inputs: {
      'scores.md': `${scoresText(scoresOf(records), left).join('\n')}\n`,
      ...(await overlayInputs(trees, sha)),
      ...(await jobInputs(folder, records, signals)),
    },
  };
}

function showPlan(
  { limits, signals, jobs }: RetroPlan,
  host: ProposalHost,
  out: FactoryCommand['out'],
): void {
  out(`The last ${String(jobs)} jobs show:`);
  for (const [signal, ids] of signals) out(`  ${SIGNALS[signal]}: ${ids.join(', ')}`);
  out('The retro looks for changes to .factory/ on your Claude plan:');
  out(planLine('retro', limits));
  out('  reads   the settings in .factory/, the records of these jobs, their reviews,');
  out('          the logs of failed checks, the browser check reports and your notes;');
  out('          all of it goes to Claude');
  out(
    `  issues  at most ${String(limits.maxProposals)} on ${host.name}, each after a question of its own`,
  );
}

const RETRIED = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } as const;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What a retro that was cut off left behind: job texts nobody would ever remove. */
async function removeOldLooks(parent: string, out: FactoryCommand['out']): Promise<void> {
  for (const name of await readdir(parent)) {
    const path = join(parent, name);
    // A younger one may belong to a retro that still runs.
    const info = await lstatIfAny(path);
    if (info === undefined || Date.now() - info.mtimeMs < DAY_MS) continue;
    await rm(path, RETRIED).catch(() => {
      out(`an earlier retro left ${path}, which cannot be removed; delete it by hand`);
    });
  }
}

/** Runs the agent in an empty folder of its own; what the jobs said does not stay there. */
async function look(
  plan: RetroPlan,
  host: ProposalHost,
  { wiring, out }: FactoryCommand,
): Promise<Retro> {
  // Before anything is paid for: without them a settled change could be proposed again.
  const earlier = ofKind(await host.known(wiring.signal), 'retro');
  const known = new Set(earlier.map(({ fingerprint }) => fingerprint));
  const parent = join(wiring.xypeHome, 'retro');
  await mkdir(parent, { recursive: true });
  await removeOldLooks(parent, out);
  const place = await mkdtemp(join(parent, 'look-'));
  try {
    const work = join(place, 'work');
    await mkdir(work);
    const systemPromptFile = join(place, 'retro.md');
    await writeFile(systemPromptFile, plan.prompt);
    const deps = { runner: claudeOf(wiring).runner, work, systemPromptFile, report: out };
    return await retro(deps, plan.limits, { ...plan, known }, wiring.signal);
  } finally {
    await rm(place, RETRIED);
  }
}

/** Asks for every issue by itself, since each changes how the factory works; false after an error. */
async function createEach(
  drafts: readonly ProposalDraft[],
  host: ProposalHost,
  { wiring, out }: FactoryCommand,
): Promise<boolean> {
  let allFine = true;
  for (const draft of drafts) {
    out(draftText(draft));
    if (!(await wiring.confirm(`Create this issue on ${host.name}? [y/N] `))) {
      out('Not created.');
      continue;
    }
    try {
      out((await host.create(draft, wiring.signal)).url);
    } catch (error) {
      if (!(error instanceof FactoryError) || wiring.signal.aborted) throw error;
      // The others are paid for and kept nowhere else.
      out(`not created as it should be: ${error.message}`);
      allFine = false;
    }
  }
  return allFine;
}

/** `retro`: proposes changes to the project's factory settings from its own last jobs. */
export async function retroCommand(command: FactoryCommand): Promise<number> {
  const { wiring, out, root } = command;
  needsPerson(command, 'retro');
  const plan = await planOf(command);
  plan.left.forEach((line) => {
    out(line);
  });
  if (plan.signals.size === 0) {
    out(`Nothing to learn yet: no kind of trouble shows in ${String(MIN_JOBS)} jobs or more.`);
    return 0;
  }
  await readyForAgent(command);
  const host = await wiring.proposals(root);
  showPlan(plan, host, out);
  if (!(await wiring.confirm('Start the retro now? [y/N] '))) {
    out('Nothing ran.');
    return 0;
  }
  const { proposals, dropped, turns, costUsd } = await look(plan, host, command);
  out(
    `retro: ${String(turns)} turns, $${costUsd.toFixed(2)}, ${String(proposals.length)} proposals`,
  );
  for (const why of dropped) out(`dropped: ${why}`);
  const hide = { address: plan.address, folders: privateFolders(command) };
  const drafts = proposals.map((proposal) => retroDraft(proposal, plan, hide));
  return (await createEach(withoutLeaks(drafts, out), host, command)) ? 0 : 1;
}
