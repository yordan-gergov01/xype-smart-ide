import type { Measure, Week } from '@/hub/reports.ts';
import { Table } from '@/ui/figures.tsx';
import { dayName, money, weekEnd, whole } from '@/ui/format.ts';
import { Heads, Numbers, ofAll } from '@/ui/numbers.tsx';

const SHOWN = [
  'spec_first',
  'checks_first',
  'review_first',
  'stopped',
] as const satisfies Measure[];

interface WeeksProps {
  readonly weeks: readonly Week[];
  readonly first: string;
  readonly last: string;
}

/** The same numbers week by week. One week says nothing about a trend. */
export function Weeks({ weeks, first, last }: WeeksProps) {
  if (weeks.length < 2) return null;
  const heads = [
    ...['Jobs ended', 'Spec first time', 'Checks first time', 'Review first time'],
    ...['Stopped for a person', 'Median cost, merged'],
  ];
  return (
    <>
      <Table title="Week by week">
        <Heads first="Week from Monday (UTC)" rest={heads} />
        <tbody>
          {weeks.map((week) => {
            const whole_ = week.monday >= first && weekEnd(week.monday) <= last;
            const { mergedWork } = week;
            return (
              <tr key={week.monday}>
                <th scope="row">
                  {dayName(week.monday)}
                  {!whole_ && <span className="quiet"> (part of the week)</span>}
                </th>
                <Numbers
                  values={[
                    whole(week.merged + week.rejected),
                    ...SHOWN.map((measure) => ofAll(week.shares[measure], 'Not known')),
                    mergedWork === null ? 'Not known' : money(mergedWork.estimatedCostUsd),
                  ]}
                />
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="quiet">Weeks in which no job ended are left out.</p>
    </>
  );
}
