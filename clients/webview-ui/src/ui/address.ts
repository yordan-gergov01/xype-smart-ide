// The page's address after `#/`: the view, the period, the filters, and for a job or a list
// what it is about. Whatever is not known is left out, never passed on.

import { useMemo, useSyncExternalStore } from 'react';

import { PERIODS, type PeriodDays } from './period-picker.tsx';

import type { ReportName } from '@/hub/hub.ts';
import { ID, isPart, without, type Params } from '@/hub/params.ts';

export const VIEWS = [
  'board',
  'spending',
  'cycle-time',
  'evaluation',
  'system',
  'jobs',
  'job',
] as const;
export type View = (typeof VIEWS)[number];

export interface Address {
  readonly view: View;
  readonly days: PeriodDays;
  /** The filters and the number asked about; the period comes from `days`. */
  readonly asked: Params;
  /** Whose number the list of jobs is about. */
  readonly report: ReportName;
  /** The job of the `job` view. */
  readonly id: string | undefined;
}

const DEFAULT_DAYS: PeriodDays = 30;

export function readAddress(hash: string): Address {
  const [path = '', query = ''] = hash.replace(/^#\//, '').split('?', 2);
  const { days, report, id, ...rest } = Object.fromEntries(new URLSearchParams(query));
  const asked: Params = Object.fromEntries(
    Object.entries(rest).filter(([name, value]) => isPart(name, value)),
  );
  return {
    view: VIEWS.find((view) => view === path) ?? 'board',
    days: PERIODS.find((period) => String(period) === days) ?? DEFAULT_DAYS,
    asked: complete(without(without(asked, 'from'), 'to')),
    report: report === 'system' ? 'system' : 'evaluation',
    id: id !== undefined && ID.test(id) ? id : undefined,
  };
}

/** The hub takes a measure only with the side that is asked for, and the other way round. */
function complete(asked: Params): Params {
  if (asked.measure === undefined) return without(asked, 'hit');
  return { ...asked, hit: asked.hit ?? 'true' };
}

export function hrefOf({ view, days, asked, report, id }: Partial<Address>): string {
  const query = new URLSearchParams({
    ...(days !== undefined && { days: String(days) }),
    ...(report !== undefined && { report }),
    ...(id !== undefined && { id }),
    ...asked,
  }).toString();
  return `#/${view ?? 'board'}${query === '' ? '' : `?${query}`}`;
}

export function useAddress(): Address {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash);
  return useMemo(() => readAddress(hash), [hash]);
}

export function goTo(address: Partial<Address>): void {
  window.location.hash = hrefOf(address);
}

function onHashChange(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
  };
}
