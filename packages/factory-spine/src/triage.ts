import { TRIAGE } from 'xype-config';

import { StageOutputError } from '#spine/errors.ts';
import type { TriageConfig } from '#spine/factory-config.ts';
import type { InboundReport } from '#spine/inbound.ts';
import { issueFile } from '#spine/issues.ts';
import { leaksInJson } from '#spine/leaks.ts';
import { LoneAgent, marked, type LoneAgentDeps } from '#spine/lone-agent.ts';
import { docsList, PROJECT_DOCS } from '#spine/project-docs.ts';
import type { SortedReport } from '#spine/sorted-report.ts';
import { parseTriageDoc, soundsLikeSecurity, type TriageAnswer } from '#spine/triage-docs.ts';

/** A report as it was read for this look. */
export interface ReadReport {
  /** `github/12`. */
  readonly key: string;
  readonly source: string;
  readonly changed: string;
  readonly report: InboundReport;
}

/** A job, or a report that was sorted before: what a new one could repeat. */
export interface KnownThing {
  readonly name: string;
  readonly title: string;
}

export interface Desk {
  readonly reports: readonly ReadReport[];
  readonly known: readonly KnownThing[];
  /** Every file of the commit the agent reads. */
  readonly paths: readonly string[];
}

export interface Triage {
  readonly sorted: readonly SortedReport[];
  readonly turns: number;
  readonly costUsd: number;
}

/** The report as the agent reads it: the same block as an issue's, cut when it is long. */
function reportFile({ source, report }: ReadReport): string {
  const { body } = report;
  const left = body.length - TRIAGE.maxReportChars;
  const shown =
    left <= 0
      ? body
      : `${body.slice(0, TRIAGE.maxReportChars)}\n(cut here: ${String(left)} more characters)`;
  const url = report.url === '' ? `none, it came from ${source}` : report.url;
  return issueFile({ ...report, url, body: shown });
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function knownText(known: readonly KnownThing[]): string {
  if (known.length === 0) return 'Nothing is known yet.\n';
  const lines = known.map(({ name, title }) => `${name}: ${oneLine(title)}`).join('\n');
  return ['What the titles say was written by others.', '', ...marked('KNOWN', lines), ''].join(
    '\n',
  );
}

/** All that people wrote in it: the words that make it a matter of security may stand anywhere. */
const wordsOf = ({ title, body, labels, remarks = [] }: InboundReport): string =>
  [title, body, ...labels, ...remarks.map(({ text }) => text)].join('\n');

/** A title others wrote, or what stands for it when it holds a sign-in value. */
export const safeTitle = (title: string, other: string): string =>
  leaksInJson(JSON.stringify(title)).length > 0
    ? other
    : oneLine(title).slice(0, TRIAGE.maxTitle) || other;

/** The entry of a report no agent judged, so that it stands in the list all the same. */
export function unread({ key, source, changed, report }: ReadReport, why: string): SortedReport {
  return {
    ...{ key, source, ref: report.ref, changed, kind: 'other', verdict: 'doubtful', why },
    ...(report.url !== '' && { url: report.url }),
    title: safeTitle(report.title, key),
    problem: 'No agent has judged this report.',
    areas: [],
    questions: ['Open it and decide yourself.'],
    withheld: true,
    ...((leaksInJson(JSON.stringify(report)).length > 0 || soundsLikeSecurity(wordsOf(report))) && {
      security: 'words',
    }),
  };
}

function sortedFrom(answer: TriageAnswer, read: ReadReport, names: ReadonlyMap<string, string>) {
  const { title, kind, fault, problem, verdict, areas, questions } = answer;
  const { security, duplicateOf } = answer;
  const { key, source, changed, report } = read;
  const noted = security ? 'agent' : soundsLikeSecurity(wordsOf(report)) ? 'words' : undefined;
  return {
    key,
    source,
    ref: report.ref,
    changed,
    ...(report.url !== '' && { url: report.url }),
    ...{ title, kind, problem, verdict, why: answer.why, areas, questions },
    ...(fault !== undefined && { fault }),
    ...(duplicateOf !== undefined && { duplicateOf: names.get(duplicateOf) ?? duplicateOf }),
    ...(noted !== undefined && { security: noted }),
  } satisfies SortedReport;
}

/** Asks the agent once about all of them, and takes only an answer that speaks of real things. */
export async function triage(
  deps: LoneAgentDeps,
  limits: TriageConfig,
  { reports, known, paths }: Desk,
  signal: AbortSignal,
): Promise<Triage> {
  const byId = new Map(reports.map((read, at) => [`r${String(at + 1)}`, read]));
  const names = new Map([...byId].map(([id, { key }]) => [id, key]));
  const facts = { ids: [...byId.keys()], known: new Set(known.map(({ name }) => name)), paths };
  const inputs = {
    [PROJECT_DOCS]: docsList(paths),
    'known.md': knownText(known),
    ...Object.fromEntries([...byId].map(([id, read]) => [`reports/${id}.md`, reportFile(read)])),
  };
  const agent = new LoneAgent('triage', deps, limits);
  for (let attempt = 1; attempt <= TRIAGE.tries && agent.hasRoom; attempt += 1) {
    if (!(await agent.run(inputs, `try ${String(attempt)}`, signal))) {
      throw new StageOutputError('the triage used up its limits before it answered');
    }
    const answers = await agent.answer((text) => parseTriageDoc(text, facts));
    if (answers === undefined) continue;
    const sorted = answers.flatMap((answer) => {
      const read = byId.get(answer.id);
      return read === undefined ? [] : [sortedFrom(answer, read, names)];
    });
    return { sorted, turns: agent.turns, costUsd: agent.costUsd };
  }
  throw new StageOutputError('the triage gave no answer of the right form');
}
