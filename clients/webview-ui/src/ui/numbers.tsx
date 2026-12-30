import type { ReactNode } from 'react';

import type { Address } from './address.ts';
import { Bar } from './figures.tsx';
import { percent, whole } from './format.ts';
import { To } from './link.tsx';

import type { Share } from '@/hub/reports.ts';

export const NOT_COUNTED = 'Not counted';

export const ofAll = ({ hits, of }: Share, none = NOT_COUNTED): string =>
  of === 0 ? none : `${whole(hits)} of ${whole(of)}`;

export const withPercent = (share: Share): string =>
  `${ofAll(share)} (${percent(share.hits, share.of)})`;

interface ShareCellProps {
  readonly share: Share;
  /** The jobs behind the number. */
  readonly behind?: Partial<Address>;
}

export function ShareCell({ share, behind }: ShareCellProps) {
  const { hits, of } = share;
  if (of === 0) return <td className="quiet">Not known</td>;
  const words = withPercent(share);
  return (
    <td>
      <Bar value={hits} max={of} />
      {behind === undefined ? words : <To address={behind}>{words}</To>}
    </td>
  );
}

export function Numbers({ values }: { readonly values: readonly ReactNode[] }) {
  return values.map((value, index) => (
    // The columns never move.
    <td key={index} className="number">
      {value}
    </td>
  ));
}

interface HeadsProps {
  readonly first: string;
  readonly rest: readonly string[];
}

export function Heads({ first, rest }: HeadsProps) {
  return (
    <thead>
      <tr>
        <th scope="col">{first}</th>
        {rest.map((name) => (
          <th key={name} scope="col" className="number">
            {name}
          </th>
        ))}
      </tr>
    </thead>
  );
}
