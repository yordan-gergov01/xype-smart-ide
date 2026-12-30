import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import { MEASURE_WORDS, SIGN_WORDS } from './measures.ts';
import type { AskedProps } from './view.ts';

import type { Job } from '@/hub/hub.ts';
import { FILTERS, only, without, type Params } from '@/hub/params.ts';
import { MEASURES, SIGNS } from '@/hub/reports.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import type { Address } from '@/ui/address.ts';
import { Answer } from '@/ui/answer.tsx';
import { Table } from '@/ui/figures.tsx';
import { askedOver, costOf, moment, STAGE_NAMES, STATUS_NAMES } from '@/ui/format.ts';
import { Github, To } from '@/ui/link.tsx';

/** The jobs behind a number of a report. */
export function JobsView(props: AskedProps) {
  const { report, asked } = props.address;
  return report === 'system' && asked.sign === undefined ? (
    <p className="quiet">This address names no number.</p>
  ) : (
    <Listed {...props} />
  );
}

function Listed({ hub, changes, address }: AskedProps) {
  const { days, asked, report } = address;
  const read = useCallback(
    (signal: AbortSignal) => hub.jobsBehind(report, askedOver(days, asked), signal),
    [hub, report, days, asked],
  );
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  return (
    <>
      <header className="report">
        <h1>{titleOf(address)}</h1>
        <To address={{ view: report, days, asked: filtersOf(address) }}>
          Back to the {report === 'system' ? 'System' : 'Evaluation'}
        </To>
      </header>
      <p className="quiet">
        {meaningOf(address)} Last {days} days{filterWords(address)}.
      </p>
      <Sides address={address} />
      <Answer answer={answer}>
        {({ jobs, next }) => (
          <>
            {jobs.length === 0 ? <p className="quiet">No such job.</p> : <JobList jobs={jobs} />}
            <p className="pages">
              {asked.after !== undefined && (
                <To address={{ ...address, asked: without(asked, 'after') }}>To the newest</To>
              )}
              {next !== null && (
                <To address={{ ...address, asked: { ...asked, after: next } }}>Older jobs</To>
              )}
            </p>
          </>
        )}
      </Answer>
    </>
  );
}

const filtersOf = ({ asked }: Address): Params => only(asked, FILTERS);

const filterWords = (address: Address): string =>
  Object.values(filtersOf(address))
    .map((word) => `, ${word}`)
    .join('');

function wordsOf({ report, asked }: Address) {
  const sign = SIGNS.find((word) => word === asked.sign);
  const measure = MEASURES.find((word) => word === asked.measure);
  if (report === 'system') return sign && SIGN_WORDS[sign];
  return measure && MEASURE_WORDS[measure];
}

const titleOf = (address: Address): string => wordsOf(address)?.name ?? 'Jobs that ended';
const meaningOf = (address: Address): string => wordsOf(address)?.meaning ?? '';

/** The jobs a share counts, and the others it knows of. */
function Sides({ address }: { readonly address: Address }) {
  const { asked, report } = address;
  if (report === 'system' || asked.measure === undefined) return null;
  const side = (hit: string, name: string) => (
    <To
      address={{ ...address, asked: { ...without(asked, 'after'), hit } }}
      current={asked.hit === hit}
    >
      {name}
    </To>
  );
  return (
    <nav className="sides" aria-label="Which jobs">
      {side('true', 'The jobs it counts')}
      {side('false', 'The others')}
    </nav>
  );
}

function JobList({ jobs }: { readonly jobs: readonly Job[] }) {
  return (
    <Table title="Jobs">
      <thead>
        <tr>
          <th scope="col">Job</th>
          <th scope="col">State</th>
          <th scope="col">Pull request</th>
          <th scope="col">Began</th>
          <th scope="col" className="number">
            Estimated cost
          </th>
        </tr>
      </thead>
      <tbody>
        {jobs.map((job) => (
          <tr key={job.id}>
            <th scope="row">
              <To address={{ view: 'job', id: job.id }}>
                {job.repository} #{job.issue.number}
              </To>
            </th>
            <td>
              {STATUS_NAMES[job.status]} <span className="quiet">{STAGE_NAMES[job.stage]}</span>
            </td>
            <td>{job.pr !== null && <Github link={job.pr}>#{job.pr.number}</Github>}</td>
            <td>{moment(job.createdAt)}</td>
            <td className="number">{costOf(job)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
