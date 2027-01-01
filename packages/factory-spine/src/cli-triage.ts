import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { TRIAGE } from 'xype-config';

import {
  agentText,
  needsPerson,
  readyForAgent,
  removeLook,
  removeOldLooks,
} from '#spine/cli-agent.ts';
import { choicesFor } from '#spine/cli-models.ts';
import { claudeOf, planLine, type FactoryCommand } from '#spine/cli-run.ts';
import {
  ConfigInvalidError,
  FactoryError,
  SessionFailedError,
  StageOutputError,
} from '#spine/errors.ts';
import { parseFactoryConfig, type TriageConfig } from '#spine/factory-config.ts';
import { JobFolder } from '#spine/job-folder.ts';
import { issueTitle } from '#spine/job-view.ts';
import { withChoices } from '#spine/model-choice.ts';
import { printable } from '#spine/printable.ts';
import { copyCommit } from '#spine/project-copy.ts';
import { ReportStore, type KeptReports } from '#spine/report-store.ts';
import { replaced, type SortedReport } from '#spine/sorted-report.ts';
import { bySeverity, sortedText } from '#spine/sorted-view.ts';
import { gather, nextBatch, standsForItself } from '#spine/triage-queue.ts';
import { afterFailure, isHopeless, settled } from '#spine/triage-turns.ts';
import {
  safeTitle,
  triage,
  unread,
  type KnownThing,
  type ReadReport,
  type Triage,
} from '#spine/triage.ts';
import { Worktrees } from '#spine/worktrees.ts';

/** Jobs and earlier reports a new one could repeat; of duplicates only the original. */
async function knownThings(
  { spine, root }: FactoryCommand,
  list: readonly SortedReport[],
): Promise<readonly KnownThing[]> {
  const folder = new JobFolder(root);
  const jobs: KnownThing[] = [];
  for (const { id } of (await spine.list()).slice(-TRIAGE.maxKnown)) {
    const title = issueTitle((await folder.read(id, 'issue.md')) ?? '') ?? '';
    jobs.push({ name: id, title: safeTitle(title, 'its title is not known') });
  }
  const originals = list.filter(standsForItself);
  // The newest of each source stand first.
  const reports = [...new Set(originals.map(({ source }) => source))].flatMap((name) =>
    originals.filter(({ source }) => source === name).slice(0, TRIAGE.maxKnown),
  );
  return [...jobs, ...reports.map(({ key, title }) => ({ name: key, title }))];
}

interface TriagePlan {
  readonly trees: Worktrees;
  readonly sha: string;
  readonly limits: TriageConfig;
  readonly prompt: string;
}

async function planOf({ root, wiring }: FactoryCommand): Promise<TriagePlan> {
  const trees = await Worktrees.open(root, wiring.xypeHome);
  const sha = await trees.projectHead();
  const text = await trees.readAtBase(sha, '.factory/config.json');
  if (text === undefined) throw new ConfigInvalidError('the project has none committed');
  const config = withChoices(parseFactoryConfig(text), await choicesFor(trees, wiring.xypeHome));
  return { trees, sha, limits: config.triage, prompt: await agentText(trees, sha, 'triage') };
}

/** Runs the agent in a copy of the last commit, which is deleted again. */
async function look(
  { trees, sha, limits, prompt }: TriagePlan,
  desk: { readonly reports: readonly ReadReport[]; readonly known: readonly KnownThing[] },
  { wiring, out }: FactoryCommand,
): Promise<Triage> {
  const parent = join(wiring.xypeHome, 'triage-look');
  await mkdir(parent, { recursive: true });
  await removeOldLooks(parent, 'triage', out);
  const place = await mkdtemp(join(parent, 'look-'));
  try {
    const at = { place, name: 'work' };
    const work = await copyCommit(trees.root, sha, at, wiring.signal);
    const systemPromptFile = join(place, 'triage.md');
    await writeFile(systemPromptFile, prompt);
    const deps = { runner: claudeOf(wiring).runner, work, systemPromptFile, report: out };
    const paths = await trees.pathsAtBase(sha);
    return await triage(deps, limits, { ...desk, paths }, wiring.signal);
  } finally {
    await removeLook(place, 'triage', out);
  }
}

function showPlan(
  reports: readonly ReadReport[],
  left: number,
  limits: TriageConfig,
  out: FactoryCommand['out'],
): void {
  out(`New reports to sort: ${String(reports.length)}`);
  for (const source of new Set(reports.map((one) => one.source))) {
    const many = reports.filter((one) => one.source === source).length;
    out(`  ${source}: ${String(many)}`);
  }
  if (left > 0) out(`  ${String(left)} more wait for the next time.`);
  out('The triage reads them on your Claude plan:');
  out(planLine('triage', limits));
  out('  reads   these reports with their comments, and the last commit of the project;');
  out('          all of it goes to Claude');
  out('  writes  a list on this computer only. No ticket is changed and no job is started.');
}

/** What a look starts from, and the most reports the project allows in one. */
interface Before extends KeptReports {
  readonly read: readonly ReadReport[];
  readonly most: number;
}

/** What becomes of a look that gave no answer: smaller looks next time, and at last a person. */
async function keepFailed(
  error: unknown,
  { read, reports, turns, most }: Before,
  store: ReportStore,
): Promise<never> {
  const counts = error instanceof StageOutputError || error instanceof SessionFailedError;
  if (!counts) throw error;
  const keys = read.map(({ key }) => key);
  if (!isHopeless(turns, keys, most)) {
    await store.keep({ reports, turns: afterFailure(turns, keys, most) });
    throw new StageOutputError(`${error.message}; the next triage takes fewer of them at once`);
  }
  const why = 'The agent was asked about it alone, more than once, and gave no usable answer.';
  const entries = read.map((one) => unread(one, why));
  // Its failures are kept: changed, it is looked at alone again and spoils no other look.
  const left = settled(turns, keys, { forgiven: false });
  await store.keep({ reports: replaced(reports, entries), turns: left });
  throw new StageOutputError(`${error.message}; ${keys.join()} stands in the list for you to read`);
}

function summary({ sorted, turns, costUsd }: Triage): string {
  const count = (is: (report: SortedReport) => boolean): string => String(sorted.filter(is).length);
  return (
    `triage: ${String(turns)} turns, $${costUsd.toFixed(2)}; sorted ${String(sorted.length)}: ` +
    `${count(({ security }) => security !== undefined)} about security, ` +
    `${count(({ duplicateOf }) => duplicateOf !== undefined)} duplicates, ` +
    `${count(({ questions }) => questions.length > 0)} with a question for you. ` +
    'The command reports shows them.'
  );
}

async function sortNew(command: FactoryCommand, store: ReportStore): Promise<number> {
  const { wiring, out } = command;
  const plan = await planOf(command);
  const queue = await gather(command, store);
  const { silent } = queue;
  await store.keep({ reports: queue.kept, turns: queue.turns });
  if (queue.waiting.length === 0) {
    const but = silent.length === 0 ? '' : `; not looked at: ${silent.join(', ')}`;
    out(`No new report waits${but}.`);
    return 0;
  }
  await readyForAgent(command);
  const most = plan.limits.maxReports;
  const { reports: read, turns, ...batch } = await nextBatch(queue, most, command);
  const reports = replaced(queue.kept, batch.fresh).filter(({ key }) => !batch.gone.has(key));
  // Until the agent has answered, what it said before stays, marked as outdated.
  await store.keep({ reports, turns });
  if (read.length === 0) {
    out(`The agent got none of the new reports; ${String(batch.forYou)} are for you to read.`);
    return batch.forYou + batch.gone.size > 0 ? 0 : 1;
  }
  showPlan(read, batch.left, plan.limits, out);
  if (!(await wiring.confirm('Sort them now? [y/N] '))) {
    out('Nothing ran.');
    return 0;
  }
  const known = await knownThings(command, reports);
  const found = await look(plan, { reports: read, known }, command).catch((error: unknown) =>
    keepFailed(error, { read, reports, turns, most }, store),
  );
  const keys = read.map(({ key }) => key);
  await store.keep({
    reports: replaced(reports, found.sorted),
    turns: settled(turns, keys, { forgiven: true }),
  });
  out(summary(found));
  return 0;
}

/** The reports of a project, for the command line and the IDE. */
export async function projectReports(root: string, xypeHome: string): Promise<ReportStore> {
  return new ReportStore(xypeHome, (await Worktrees.open(root, xypeHome)).key);
}

const storeOf = ({ root, wiring }: FactoryCommand): Promise<ReportStore> =>
  projectReports(root, wiring.xypeHome);

/** `triage`: puts the new reports of every source into one form, in a list on this machine. */
async function triageCommand(command: FactoryCommand): Promise<number> {
  needsPerson(command, 'triage');
  const store = await storeOf(command);
  return store.locked(() => sortNew(command, store));
}

/** `reports`: the sorted ones, what touches security first. Asks nobody and costs nothing. */
async function showReports(command: FactoryCommand): Promise<number> {
  const store = await storeOf(command);
  const sorted = bySeverity(await store.sorted());
  const waiting = await store.notSorted();
  for (const report of sorted) command.out(printable(sortedText(report)));
  for (const { ref, title } of waiting) command.out(printable(`${ref}: ${title} (not sorted yet)`));
  if (sorted.length + waiting.length === 0) command.out('No report is sorted yet: run triage.');
  return 0;
}

/** `report`: a person types or pastes what somebody told them. */
async function addReport(command: FactoryCommand): Promise<number> {
  needsPerson(command, 'report');
  const words = await command.wiring.ask('What was reported? The first line is its title.');
  const ref = await (await storeOf(command)).add(words);
  command.out(`Kept as ${ref} on this computer; the next triage sorts it.`);
  return 0;
}

/** `drop-report <ref>`: deletes a typed one; the others go when they are closed at their source. */
export async function dropReport(ref: string, command: FactoryCommand): Promise<number> {
  needsPerson(command, 'drop-report');
  const gone = await (await storeOf(command)).drop(ref);
  if (!gone) {
    throw new FactoryError('only a report that was typed here can be deleted: close the others');
  }
  command.out('Deleted.');
  return 0;
}

/** The commands about reports, none with an argument. */
export const TRIAGE_COMMANDS: ReadonlyMap<string, (command: FactoryCommand) => Promise<number>> =
  new Map([
    ['triage', triageCommand],
    ['reports', showReports],
    ['report', addReport],
  ]);
