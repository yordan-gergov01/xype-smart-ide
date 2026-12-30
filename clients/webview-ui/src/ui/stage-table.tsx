import { Bar, Table } from './figures.tsx';
import { duration, STAGE_NAMES, whole } from './format.ts';

import type { Spread, Stage } from '@/hub/hub.ts';

export interface StageRow {
  readonly stage: Stage;
  readonly jobs: number;
  readonly working: Spread;
  readonly waiting: Spread;
}

interface StageTableProps {
  readonly rows: readonly StageRow[];
  /** What the time without a person is called. */
  readonly working: string;
}

export function StageTable({ rows, working }: StageTableProps) {
  // One scale for both columns, so a long wait looks long next to short work.
  const max = Math.max(...rows.flatMap((s) => [s.working.p90Seconds, s.waiting.p90Seconds]));
  return (
    <Table title="Time per stage">
      <thead>
        <tr>
          <th scope="col">Stage</th>
          <th scope="col" className="wide">
            {working}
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
        {rows.map((row) => (
          <tr key={row.stage}>
            <th scope="row">{STAGE_NAMES[row.stage]}</th>
            <SpreadCell spread={row.working} max={max} />
            <SpreadCell spread={row.waiting} max={max} />
            <td className="number">{whole(row.jobs)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

export function slow({ p90Seconds }: Spread): string {
  return `90% within ${duration(p90Seconds)}`;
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
