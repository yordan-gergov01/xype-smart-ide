import { useState, type KeyboardEvent } from 'react';

import { share } from './figures.tsx';
import { counted, dayName, money } from './format.ts';

export interface DayCost {
  readonly day: string;
  readonly runs: number;
  readonly estimatedCostUsd: number;
}

const STEPS: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
  PageDown: -7,
  PageUp: 7,
  Home: -Infinity,
  End: Infinity,
};

/** A column per day. The pointer or the arrow keys pick the day whose numbers are shown. */
export function DayChart({ days }: { readonly days: readonly DayCost[] }) {
  const [picked, setPicked] = useState<string>();
  // The last day until one is picked, or when the picked one has left the period.
  const found = days.findIndex(({ day }) => day === picked);
  const index = found === -1 ? days.length - 1 : found;
  const max = niceMax(Math.max(...days.map((day) => day.estimatedCostUsd)));
  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setPicked(days[Math.min(days.length - 1, Math.max(0, index + step))]?.day);
  };
  const shown = describe(days[index]);
  return (
    <div className="day-chart">
      <p className="readout">{shown}</p>
      <div className="plot">
        <div className="scale" aria-hidden="true">
          <span>{money(max)}</span>
          <span>{money(max / 2)}</span>
          <span>{money(0)}</span>
        </div>
        <div
          className="columns"
          role="slider"
          tabIndex={0}
          aria-label="Estimated cost by day"
          aria-valuemin={1}
          aria-valuemax={days.length}
          aria-valuenow={index + 1}
          aria-valuetext={shown}
          onKeyDown={onKeyDown}
        >
          <Columns days={days} max={max} index={index} onPick={setPicked} />
        </div>
        <div className="dates" aria-hidden="true">
          <span>{dayName(days[0]?.day ?? '')}</span>
          <span>{dayName(days.at(-1)?.day ?? '')}</span>
        </div>
      </div>
    </div>
  );
}

interface ColumnsProps {
  readonly days: readonly DayCost[];
  readonly max: number;
  readonly index: number;
  readonly onPick: (day: string) => void;
}

function Columns({ days, max, index, onPick }: ColumnsProps) {
  return (
    <svg viewBox={`0 0 ${String(days.length)} 100`} preserveAspectRatio="none" aria-hidden="true">
      {[0, 50, 100].map((y) => (
        <line key={y} className="grid" x1="0" x2={days.length} y1={y} y2={y} />
      ))}
      {days.map(({ day, estimatedCostUsd }, x) => {
        const height = share(estimatedCostUsd, max);
        const pick = () => {
          onPick(day);
        };
        return (
          <g key={day} className={x === index ? 'picked' : undefined}>
            <rect className="fill" x={x + 0.15} width="0.7" y={100 - height} height={height} />
            <rect
              className="hit"
              x={x}
              width="1"
              height="100"
              onPointerEnter={pick}
              onClick={pick}
            />
          </g>
        );
      })}
    </svg>
  );
}

function describe(day: DayCost | undefined): string {
  if (day === undefined) return '';
  return `${dayName(day.day)}: estimated cost ${money(day.estimatedCostUsd)}, ${counted(day.runs, 'run')}`;
}

/** The next of 1, 2, 5, 10, 20, 50, … so the scale reads easily. */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((size) => size * power >= value) ?? 10;
  return step * power;
}
