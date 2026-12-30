import { useCallback, useMemo } from 'react';
import { DASHBOARD } from 'xype-config';

import { AgentTables } from './agents.tsx';
import { MEASURE_WORDS, ORIGINS, RESULTS } from './measures.ts';
import { ChecksTable, Reviews } from './reviews.tsx';
import type { AskedProps } from './view.ts';
import { Weeks } from './weeks.tsx';

import type { Evaluation, JobResults, Measure, Share } from '@/hub/reports.ts';
import { FILTERS, only } from '@/hub/params.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import type { Address } from '@/ui/address.ts';
import { Answer } from '@/ui/answer.tsx';
import { Stat, Table } from '@/ui/figures.tsx';
import { Filters } from '@/ui/filters.tsx';
import { askedOver, counted, duration, money, whole } from '@/ui/format.ts';
import { To } from '@/ui/link.tsx';
import { ofAll, ShareCell } from '@/ui/numbers.tsx';
import { PeriodPicker } from '@/ui/period-picker.tsx';

export function EvaluationView({ hub, changes, address, onAddress }: AskedProps) {
  const { days, asked } = address;
  const read = useCallback(
    (signal: AbortSignal) => hub.evaluation(askedOver(days, only(asked, FILTERS)), signal),
    [hub, days, asked],
  );
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  const { repositories = [], models = [] } = answer.value?.choices ?? {};
  return (
    <>
      <header className="report">
        <h1>Evaluation</h1>
        <PeriodPicker
          days={days}
          onChange={(chosen) => {
            onAddress({ ...address, days: chosen });
          }}
        />
      </header>
      <p className="quiet">
        The jobs that were merged, refused or cancelled in this period, with all that happened to
        them. There is no total score. Every number says what it counts, and those of whole jobs in
        this period lead to the jobs.
      </p>
      <Filters
        shown={FILTERS}
        asked={asked}
        choices={{ repository: repositories, model: models }}
        onAsk={(chosen) => {
          onAddress({ ...address, asked: chosen });
        }}
      />
      {(asked.agent ?? asked.model ?? asked.stage) !== undefined && (
        <p className="quiet">
          These are the jobs with such a run of an agent. Only the tables of agents are about those
          runs alone; every other number is about the whole jobs.
        </p>
      )}
      <Answer answer={answer}>
        {(evaluation) => <Report evaluation={evaluation} address={address} />}
      </Answer>
    </>
  );
}

interface ReportProps {
  readonly evaluation: Evaluation;
  readonly address: Address;
}

function Report({ evaluation, address }: ReportProps) {
  const { jobs, before, weeks, checks, agents, versions, lenses } = evaluation;
  const behind = useMemo(() => {
    const { days, asked } = address;
    const about = { view: 'jobs', report: 'evaluation', days } as const;
    return {
      ended: (ending: string) => ({ ...about, asked: { ...only(asked, FILTERS), ending } }),
      measure: (measure: Measure, { hits }: Share) => ({
        ...about,
        asked: { ...only(asked, FILTERS), measure, hit: String(hits > 0) },
      }),
    };
  }, [address]);
  if (jobs.merged + jobs.rejected === 0) {
    return <p className="quiet">No job ended in this period.</p>;
  }
  return (
    <>
      <Totals jobs={jobs} behind={behind} />
      <JobTable jobs={jobs} before={before} behind={behind} />
      <Weeks weeks={weeks} first={evaluation.first} last={evaluation.last} />
      <Origins jobs={jobs} behind={behind} />
      <AgentTables agents={agents} versions={versions} />
      <ChecksTable checks={checks} />
      <Reviews lenses={lenses} />
      <NotMeasured />
    </>
  );
}

interface Behind {
  readonly ended: (ending: string) => Partial<Address>;
  readonly measure: (measure: Measure, share: Share) => Partial<Address>;
}

function Totals({ jobs, behind }: { readonly jobs: JobResults; readonly behind: Behind }) {
  const { mergedWork, rejectedCostUsd } = jobs;
  return (
    <dl className="stats">
      <Stat
        label="Jobs merged"
        value={<To address={behind.ended('merged')}>{whole(jobs.merged)}</To>}
      />
      <Stat
        label="Refused or cancelled"
        value={<To address={behind.ended('rejected')}>{whole(jobs.rejected)}</To>}
        {...(rejectedCostUsd !== null && { note: `${money(rejectedCostUsd)} estimated cost` })}
      />
      {mergedWork !== null && (
        <>
          <Stat
            label="Median cost of a merged job"
            value={money(mergedWork.estimatedCostUsd)}
            note={`${whole(mergedWork.jobs)} of ${whole(jobs.merged)} jobs with a known cost`}
          />
          <Stat label="Median time agents worked" value={duration(mergedWork.agentSeconds)} />
          <Stat label="Median turns of a merged job" value={whole(mergedWork.turns)} />
        </>
      )}
    </dl>
  );
}

interface JobTableProps {
  readonly jobs: JobResults;
  readonly before: JobResults;
  readonly behind: Behind;
}

function JobTable({ jobs, before, behind }: JobTableProps) {
  return (
    <>
      <Table title="How the jobs went">
        <thead>
          <tr>
            <th scope="col">Result</th>
            <th scope="col">Jobs</th>
            <th scope="col">Period before</th>
            <th scope="col" className="wide">
              What it counts
            </th>
          </tr>
        </thead>
        <tbody>
          {RESULTS.map((measure) => {
            const { name, meaning } = MEASURE_WORDS[measure];
            const share = jobs.shares[measure];
            const more = `${counted(jobs.extraBuilds, 'more build')} in all.`;
            return (
              <tr key={measure}>
                <th scope="row">{name}</th>
                <ShareCell share={share} behind={behind.measure(measure, share)} />
                <td>{beforeWords(share, before.shares[measure])}</td>
                <td className="quiet">{measure === 'rebuilt' ? `${meaning} ${more}` : meaning}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="quiet">
        The period before has as many days as this one and ends where it begins. With fewer than{' '}
        {DASHBOARD.minCompared} jobs on either side a difference is mostly chance.
      </p>
    </>
  );
}

function beforeWords(now: Share, before: Share): string {
  if (before.of === 0) return 'Not known';
  const few = Math.min(now.of, before.of) < DASHBOARD.minCompared;
  return few ? `${ofAll(before)}, too few to compare` : ofAll(before);
}

function Origins({ jobs, behind }: { readonly jobs: JobResults; readonly behind: Behind }) {
  return (
    <section className="part" aria-labelledby="origins">
      <h2 id="origins">Where a poor result may come from</h2>
      <p className="quiet">
        Signs counted from the records, not a verdict on a cause. One job can show several.
      </p>
      <Table title="Signs">
        <thead>
          <tr>
            <th scope="col">May point to</th>
            <th scope="col">Sign</th>
            <th scope="col">Jobs</th>
            <th scope="col" className="wide">
              What it counts
            </th>
          </tr>
        </thead>
        {ORIGINS.map(({ name, signs }) => (
          <tbody key={name}>
            {signs.map((measure, index) => (
              <tr key={measure}>
                {index === 0 && (
                  <th scope="rowgroup" rowSpan={signs.length}>
                    {name}
                  </th>
                )}
                <th scope="row">{MEASURE_WORDS[measure].name}</th>
                <ShareCell
                  share={jobs.shares[measure]}
                  behind={behind.measure(measure, jobs.shares[measure])}
                />
                <td className="quiet">{MEASURE_WORDS[measure].meaning}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </Table>
      <p className="quiet">
        No record tells yet whether the project’s architecture or too little context was the cause.
      </p>
    </section>
  );
}

function NotMeasured() {
  return (
    <section className="part" aria-labelledby="not-measured">
      <h2 id="not-measured">Not measured yet</h2>
      <p className="quiet">
        Test coverage, mutation testing, static analysis, architecture violations and regressions:
        the project’s checks only say passed or failed. Defects people report after the merge,
        tickets opened again and problems that keep coming back.
      </p>
    </section>
  );
}
