import { useCallback } from 'react';
import { DASHBOARD } from 'xype-config';

import { type ReportProps } from './view.ts';

import type { Spend, Spending } from '@/hub/hub.ts';
import { useLiveQuery } from '@/live/use-live.ts';
import { Answer } from '@/ui/answer.tsx';
import { DayChart, type DayCost } from '@/ui/day-chart.tsx';
import { Bar, Stat, Table } from '@/ui/figures.tsx';
import { dayName, daysOf, lastDays, money, STAGE_NAMES, whole } from '@/ui/format.ts';
import { PeriodPicker } from '@/ui/period-picker.tsx';

export function SpendingView({ hub, changes, days, onDays }: ReportProps) {
  const read = useCallback(
    (signal: AbortSignal) => hub.spending(lastDays(days, new Date()), signal),
    [hub, days],
  );
  const answer = useLiveQuery(read, changes, DASHBOARD.reportRefreshMs);
  return (
    <>
      <header className="report">
        <h1>Spending (estimated cost)</h1>
        <PeriodPicker days={days} onChange={onDays} />
      </header>
      <p className="quiet">
        Claude Code estimates the cost of each run from a price table. It is not a bill; on a
        subscription it shows usage, not money.
      </p>
      <Answer answer={answer}>{(spending) => <Report spending={spending} />}</Answer>
    </>
  );
}

function Report({ spending }: { readonly spending: Spending }) {
  const { total, byModel, byStage } = spending;
  if (total.runs === 0) return <p className="quiet">No agent ran in this period.</p>;
  const costliest = byModel.toSorted((a, b) => b.estimatedCostUsd - a.estimatedCostUsd);
  return (
    <>
      <dl className="stats">
        <Stat label="Estimated cost" value={money(total.estimatedCostUsd)} />
        <Stat label="Agent runs" value={whole(total.runs)} />
      </dl>
      <ByDay days={everyDay(spending)} />
      <CostTable
        title="Estimated cost by model"
        head="Model"
        rows={costliest.map((spend) => ({ ...spend, name: spend.model }))}
      />
      <CostTable
        title="Estimated cost by stage"
        head="Stage"
        rows={byStage.map((spend) => ({ ...spend, name: STAGE_NAMES[spend.stage] }))}
      />
    </>
  );
}

function ByDay({ days }: { readonly days: readonly DayCost[] }) {
  return (
    <section aria-labelledby="by-day">
      <h2 id="by-day">Estimated cost by day (UTC)</h2>
      <DayChart days={days} />
      <details>
        <summary>Show as a table</summary>
        <CostTable
          title="Estimated cost by day"
          head="Day (UTC)"
          rows={days
            .filter(({ runs }) => runs > 0)
            .map((day) => ({ ...day, name: dayName(day.day) }))}
        />
      </details>
    </section>
  );
}

interface CostTableProps {
  readonly title: string;
  readonly head: string;
  readonly rows: readonly (Spend & { readonly name: string })[];
}

function CostTable({ title, head, rows }: CostTableProps) {
  const max = Math.max(...rows.map((row) => row.estimatedCostUsd));
  return (
    <Table title={title}>
      <thead>
        <tr>
          <th scope="col">{head}</th>
          <th scope="col" className="wide">
            Estimated cost
          </th>
          <th scope="col" className="number">
            Runs
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ name, runs, estimatedCostUsd }) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>
              <Bar value={estimatedCostUsd} max={max} />
              {money(estimatedCostUsd)}
            </td>
            <td className="number">{whole(runs)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** The hub leaves out days without runs; a chart of time must not. */
function everyDay(spending: Spending): readonly DayCost[] {
  const known = new Map(spending.byDay.map((day) => [day.day, day]));
  return daysOf(spending).map((day) => known.get(day) ?? { day, runs: 0, estimatedCostUsd: 0 });
}
