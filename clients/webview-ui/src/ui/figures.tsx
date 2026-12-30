// Charts drawn by hand: one hue, one scale, and the numbers next to the marks.

import type { ReactNode } from 'react';

interface BarProps {
  readonly value: number;
  readonly max: number;
  /** A second value on the same scale, drawn as a line. */
  readonly mark?: number;
}

/** A horizontal bar for a table cell. The cell's text says the same, so it is decoration. */
export function Bar({ value, max, mark }: BarProps) {
  return (
    <svg className="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
      <rect className="track" width="100" height="10" />
      <rect className="fill" width={share(value, max)} height="10" />
      {mark !== undefined && mark > 0 && (
        <line className="mark" x1={share(mark, max)} x2={share(mark, max)} y1="0" y2="10" />
      )}
    </svg>
  );
}

/** `value` as a percentage of `max`. */
export function share(value: number, max: number): number {
  return max > 0 ? Math.min(100, (value / max) * 100) : 0;
}

interface TableProps {
  readonly title: string;
  readonly children: ReactNode;
}

/** A table that scrolls sideways in a narrow window, with the keyboard too. */
export function Table({ title, children }: TableProps) {
  return (
    <div className="table" role="region" aria-label={title} tabIndex={0}>
      <table>
        <caption>{title}</caption>
        {children}
      </table>
    </div>
  );
}

interface StatProps {
  readonly label: string;
  readonly value: ReactNode;
  readonly note?: string;
}

export function Stat({ label, value, note }: StatProps) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>
        <strong>{value}</strong>
        {note !== undefined && <span>{note}</span>}
      </dd>
    </div>
  );
}
