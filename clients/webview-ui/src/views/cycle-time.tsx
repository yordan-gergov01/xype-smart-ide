import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import { type ReportProps } from './view.ts';

import type { CycleTime } from '@/hub/hub.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import { Answer } from '@/ui/answer.tsx';
import { Stat } from '@/ui/figures.tsx';
import { duration, lastDays, whole } from '@/ui/format.ts';
import { PeriodPicker } from '@/ui/period-picker.tsx';
import { slow, StageTable } from '@/ui/stage-table.tsx';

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
      <StageTable rows={stages} working="Working" />
      <p className="quiet">
        The bar is the median job, the line is the time within which 90% of the jobs finished.
        Medians of the stages do not add up to the median cycle time.
      </p>
    </>
  );
}
