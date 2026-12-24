import type { Hub } from '@/hub/hub.ts';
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

/** The hub runs two reports at a time for everyone, so a busy factory must not flood it. */
export const REPORT_REFRESH_MS = 10_000;
