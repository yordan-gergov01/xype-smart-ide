import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import { type ReportProps } from './view.ts';

import type { CycleTime, Spread, StageTime } from '@/hub/hub.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import { Answer } from '@/ui/answer.tsx';
import { Bar, Stat, Table } from '@/ui/figures.tsx';
import { duration, lastDays, STAGE_NAMES, whole } from '@/ui/format.ts';
import { PeriodPicker } from '@/ui/period-picker.tsx';

export function CycleTimeView({ hub, changes, days, onDays }: ReportProps) {
  const read = useCallback(
    (signal: AbortSignal) => hub.cycleTime(lastDays(days, new Date()), signal),
    [hub, days],
  );
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  return (
    <>
      <header className="report">
        <h1>Cycle time</h1>
        <PeriodPicker days={days} onChange={onDays} />
      </header>
      <p className="quiet">
        From a job’s creation to its merge, for the jobs merged in this period.
      </p>
      <Answer answer={answer}>{(cycleTime) => <Report cycleTime={cycleTime} />}</Answer>
    </>
  );
}

function Report({ cycleTime }: { readonly cycleTime: CycleTime }) {
  const { jobs, total, waiting, stages } = cycleTime;
  if (total === null || waiting === null) {
    return <p className="quiet">No job was merged in this period.</p>;
  }
  return (
    <>
      <dl className="stats">
        <Stat label="Jobs merged" value={whole(jobs)} />
        <Stat label="Median cycle time" value={duration(total.medianSeconds)} note={slow(total)} />
        <Stat
          label="Median wait for a person"
          value={duration(waiting.medianSeconds)}
          note={slow(waiting)}
        />
      </dl>
      <StageTable stages={stages} />
    </>
  );
}

function slow({ p90Seconds }: Spread): string {
  return `90% within ${duration(p90Seconds)}`;
}

function StageTable({ stages }: { readonly stages: readonly StageTime[] }) {
  // One scale for both columns, so a long wait looks long next to short work.
  const max = Math.max(...stages.flatMap((s) => [s.working.p90Seconds, s.waiting.p90Seconds]));
  return (
    <>
      <Table title="Time per stage">
        <thead>
          <tr>
            <th scope="col">Stage</th>
            <th scope="col" className="wide">
              Working
            </th>
            <th scope="col" className="wide">
              Waiting for a person
            </th>
            <th scope="col" className="number">
              Jobs
            </th>
          </tr>
        </thead>
        <tbody>
          {stages.map(({ stage, jobs, working, waiting }) => (
            <tr key={stage}>
              <th scope="row">{STAGE_NAMES[stage]}</th>
              <SpreadCell spread={working} max={max} />
              <SpreadCell spread={waiting} max={max} />
              <td className="number">{whole(jobs)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="quiet">
        The bar is the median job, the line is the time within which 90% of the jobs finished.
        Medians of the stages do not add up to the median cycle time.
      </p>
    </>
  );
}

function SpreadCell({ spread, max }: { readonly spread: Spread; readonly max: number }) {
  const { medianSeconds, p90Seconds } = spread;
  if (p90Seconds === 0) return <td className="quiet">None</td>;
  return (
    <td>
      <Bar value={medianSeconds} max={max} mark={p90Seconds} />
      {duration(medianSeconds)} <span className="quiet">({slow(spread)})</span>
    </td>
  );
}
