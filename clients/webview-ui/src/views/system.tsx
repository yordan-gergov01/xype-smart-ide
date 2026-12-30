import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import { SIGN_WORDS } from './measures.ts';
import type { AskedProps } from './view.ts';

import { only, type Params } from '@/hub/params.ts';
import { SIGNS, type Queued, type Sign, type SystemReport } from '@/hub/reports.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import type { Address } from '@/ui/address.ts';
import { Answer } from '@/ui/answer.tsx';
import { Stat, Table } from '@/ui/figures.tsx';
import { Filters } from '@/ui/filters.tsx';
import { askedOver, duration, moment, STAGE_NAMES, STATUS_NAMES, whole } from '@/ui/format.ts';
import { To } from '@/ui/link.tsx';
import { Heads, NOT_COUNTED, Numbers } from '@/ui/numbers.tsx';
import { PeriodPicker } from '@/ui/period-picker.tsx';
import { StageTable } from '@/ui/stage-table.tsx';

const projectOf = (asked: Params): Params => only(asked, ['repository']);

export function SystemView({ hub, changes, address, onAddress }: AskedProps) {
  const { days, asked } = address;
  const read = useCallback(
    (signal: AbortSignal) => hub.system(askedOver(days, projectOf(asked)), signal),
    [hub, days, asked],
  );
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  return (
    <>
      <header className="report">
        <h1>System</h1>
        <PeriodPicker
          days={days}
          onChange={(chosen) => {
            onAddress({ ...address, days: chosen });
          }}
        />
      </header>
      <p className="quiet">
        What went on around the agents in this period, in every job, also in those still open. The
        Evaluation counts only jobs that ended, so its numbers differ.
      </p>
      <Filters
        shown={['repository']}
        asked={projectOf(asked)}
        choices={{ repository: answer.value?.repositories ?? [], model: [] }}
        onAsk={(chosen) => {
          onAddress({ ...address, asked: chosen });
        }}
      />
      <Answer answer={answer}>{(report) => <Report report={report} address={address} />}</Answer>
    </>
  );
}

interface ReportProps {
  readonly report: SystemReport;
  readonly address: Address;
}

function Report({ report, address }: ReportProps) {
  const { queue, stages, signs, repeated, medianInstallSeconds } = report;
  const again = repeated === null ? undefined : Object.values(repeated).reduce((a, n) => a + n, 0);
  return (
    <>
      <Queue queue={queue} />
      <SignTable signs={signs} address={address} />
      <dl className="stats">
        <Stat
          label="Requests to Claude asked again"
          value={again === undefined ? NOT_COUNTED : whole(again)}
        />
        <Stat
          label="Median install in a box"
          value={medianInstallSeconds === null ? NOT_COUNTED : duration(medianInstallSeconds)}
        />
      </dl>
      {stages.length === 0 ? (
        <p className="quiet">No job moved on in this period.</p>
      ) : (
        <>
          <StageTable
            working="Active"
            rows={stages.map(({ active, ...load }) => ({ ...load, working: active }))}
          />
          <p className="quiet">
            The bar is the median job, the line is the time within which 90% of the jobs left the
            stage. Active is the time the job did not wait for a person, also while nothing ran. A
            stage that a job has not left yet is not counted here, but in the list of open jobs.
          </p>
        </>
      )}
    </>
  );
}

function Queue({ queue }: { readonly queue: readonly Queued[] }) {
  if (queue.length === 0) return <p className="quiet">No job is open now.</p>;
  return (
    <>
      <Table title="Open jobs now">
        <Heads first="Stage" rest={['State', 'Jobs', 'Oldest there since']} />
        <tbody>
          {queue.map(({ stage, status, jobs, oldest }) => (
            <tr key={`${stage} ${status}`}>
              <th scope="row">{STAGE_NAMES[stage]}</th>
              <Numbers values={[STATUS_NAMES[status], whole(jobs), moment(new Date(oldest))]} />
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        As of now, whatever the period. The <To address={{ view: 'board' }}>Board</To> shows each.
      </p>
    </>
  );
}

interface SignTableProps {
  readonly signs: SystemReport['signs'];
  readonly address: Address;
}

function SignTable({ signs, address: { days, asked } }: SignTableProps) {
  const behind = (sign: Sign): Partial<Address> => ({
    view: 'jobs',
    report: 'system',
    days,
    asked: { ...projectOf(asked), sign },
  });
  return (
    <>
      <Table title="What went wrong around the agents">
        <thead>
          <tr>
            <th scope="col">What</th>
            <th scope="col" className="number">
              Times
            </th>
            <th scope="col" className="number">
              Jobs
            </th>
            <th scope="col" className="wide">
              What it counts
            </th>
          </tr>
        </thead>
        <tbody>
          {SIGNS.map((sign) => {
            const { times, jobs, of } = signs[sign];
            const none = of === 0 ? NOT_COUNTED : '0';
            const some = jobs === 0 ? none : <To address={behind(sign)}>{whole(jobs)}</To>;
            return (
              <tr key={sign}>
                <th scope="row">{SIGN_WORDS[sign].name}</th>
                <Numbers values={[timesOf(times, of), some]} />
                <td className="quiet">{SIGN_WORDS[sign].meaning}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="quiet">
        “Of” are the runs or boxes that could tell; where there is none, only the bad ones are
        recorded. The rows overlap: a run out of time can also end its job’s limits. They do not add
        up.
      </p>
    </>
  );
}

function timesOf(times: number, of: number | null): string {
  if (of === null) return whole(times);
  return of === 0 ? NOT_COUNTED : `${whole(times)} of ${whole(of)}`;
}
