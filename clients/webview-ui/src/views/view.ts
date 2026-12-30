import type { Hub } from '@/hub/hub.ts';
import type { Address } from '@/ui/address.ts';
import type { PeriodDays } from '@/ui/period-picker.tsx';

/** What the shell hands to every view. */
export interface ViewProps {
  readonly hub: Hub;
  /** Moves when the view's data changed in the hub. */
  readonly changes: number;
}

/** A view over a period of days, which the shell remembers across views. */
export interface ReportProps extends ViewProps {
  readonly days: PeriodDays;
  readonly onDays: (days: PeriodDays) => void;
}

/** A view whose question is in the address: a link shows a colleague the same. */
export interface AskedProps extends ViewProps {
  readonly address: Address;
  readonly onAddress: (address: Address) => void;
}
