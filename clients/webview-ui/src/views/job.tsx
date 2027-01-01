import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import type { AskedProps } from './view.ts';

import type { Hub, Job } from '@/hub/hub.ts';
import type { HistoryEntry, JobRecord } from '@/hub/reports.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import { Answer } from '@/ui/answer.tsx';
import { Stat, Table } from '@/ui/figures.tsx';
import {
  BAND_NAMES,
  costOf,
  counted,
  duration,
  megabytes,
  moment,
  money,
  named,
  short,
  STAGE_NAMES,
  STATUS_NAMES,
} from '@/ui/format.ts';
import { Github, IssueOf } from '@/ui/link.tsx';

/** One job: what is known of it, step by step. */
export function JobView({ hub, changes, address: { id } }: AskedProps) {
  return id === undefined ? (
    <p className="quiet">This address names no job.</p>
  ) : (
    <OneJob key={id} hub={hub} changes={changes} id={id} />
  );
}

interface OneJobProps {
  readonly hub: Hub;
  readonly changes: number;
  readonly id: string;
}

function OneJob({ hub, changes, id }: OneJobProps) {
  const read = useCallback((signal: AbortSignal) => hub.job(id, signal), [hub, id]);
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  return <Answer answer={answer}>{(record) => <Record record={record} />}</Answer>;
}

/** The job's folder, as the spine names it. */
const folderOf = ({ issue }: Job): string =>
  'key' in issue ? `jira-${issue.key.toLowerCase()}` : `issue-${String(issue.number)}`;

function Record({ record: { job, history } }: { readonly record: JobRecord }) {
  return (
    <>
      <h1>
        <IssueOf job={job} />
      </h1>
      <Facts job={job} />
      <p className="quiet">
        {job.pr === null
          ? 'There is no pull request yet, so no record of evidence.'
          : 'The pull request holds the record of evidence: the approved spec, the checks, the findings and the reasons for the risk.'}{' '}
        Specs, reviews and logs stay on the machine that ran the job, in the project’s folder
        .factory/jobs/{folderOf(job)}; its page is in the Factory panel there.
      </p>
      <History history={history} />
    </>
  );
}

function Facts({ job }: { readonly job: Job }) {
  return (
    <dl className="stats">
      <Stat label={STAGE_NAMES[job.stage]} value={STATUS_NAMES[job.status]} />
      {job.pr !== null && (
        <Stat label="Pull request" value={<Github link={job.pr}>#{job.pr.number}</Github>} />
      )}
      {job.band !== null && <Stat label="Risk" value={BAND_NAMES[job.band]} />}
      <Stat label="Estimated cost" value={costOf(job)} />
    </dl>
  );
}

function History({ history }: { readonly history: readonly HistoryEntry[] }) {
  return (
    <Table title="What happened">
      <thead>
        <tr>
          <th scope="col">When</th>
          <th scope="col">What</th>
          <th scope="col" className="wide">
            Details
          </th>
        </tr>
      </thead>
      <tbody>
        {history.map((entry, index) => {
          const [what, ...details] = wordsOf(entry);
          return (
            // Entries have no id of their own, and are only ever added.
            <tr key={index}>
              <td>{moment(new Date(entry.at))}</td>
              <th scope="row">{what}</th>
              <td>{details.filter((detail) => detail !== '').join(' · ')}</td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

type Of<Type extends HistoryEntry['type']> = Extract<HistoryEntry, { readonly type: Type }>;
type Teller<Entry> = (entry: Entry) => readonly [string, ...string[]];

/** What happened, then the details. Every word is one of the factory's own. */
const TELL: { readonly [Type in HistoryEntry['type']]: Teller<Of<Type>> } = {
  'job.created': () => ['Job created'],
  'job.transition': (entry) => [
    `${STAGE_NAMES[entry.fromStage]}: ${named(entry.name.replace('.', ' '))}`,
    entry.actor === 'human' ? 'by a person' : '',
    `now ${STAGE_NAMES[entry.toStage]}, ${STATUS_NAMES[entry.toStatus].toLowerCase()}`,
    `after ${duration(entry.seconds)}`,
    entry.band === null ? '' : BAND_NAMES[entry.band],
  ],
  'agent.finished': (entry) => [
    `${named(entry.agent)} ran`,
    entry.model,
    entry.isError ? `failed: ${words(entry.outcome)}` : 'succeeded',
    counted(entry.turns, 'turn'),
    duration(entry.seconds),
    money(entry.estimatedCostUsd),
    entry.toolCalls === null ? '' : counted(entry.toolCalls, 'tool call'),
    entry.tokens === null ? '' : `${short(entry.tokens)} tokens`,
    entry.peakMb === null ? '' : `${megabytes(entry.peakMb)} of memory`,
  ],
  'checks.finished': (entry) => ['Checks ran', words(entry.outcome), duration(entry.seconds)],
  'trouble.recorded': (entry) => ['Trouble around the agents', words(entry.trouble)],
  'verdict.recorded': (entry) => [
    `Review: ${words(entry.lens)}`,
    entry.verdict === 'pass' ? 'passed' : 'asked for changes',
  ],
  'findings.settled': (entry) => [
    `Findings: ${words(entry.lens)}`,
    counted(entry.blockers, 'blocker'),
    counted(entry.majors, 'major'),
    counted(entry.minors, 'minor'),
    `${String(entry.refuted)} rejected by another agent`,
  ],
  'answer.checked': (entry) => [
    `Document of the ${words(entry.agent)}`,
    entry.accepted ? 'complete' : 'not complete, sent back',
  ],
};

const words = (word: string): string => word.replaceAll(/[_-]/g, ' ');

function wordsOf<Type extends HistoryEntry['type']>(
  entry: Of<Type> & { readonly type: Type },
): readonly [string, ...string[]] {
  const tell: Teller<Of<Type>> = TELL[entry.type];
  return tell(entry);
}
