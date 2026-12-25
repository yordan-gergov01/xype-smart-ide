export const PERIODS = [7, 30, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];

interface PeriodPickerProps {
  readonly days: PeriodDays;
  readonly onChange: (days: PeriodDays) => void;
}

export function PeriodPicker({ days, onChange }: PeriodPickerProps) {
  return (
    <label className="period">
      Period
      <select
        value={days}
        onChange={(event) => {
          const chosen = PERIODS.find((period) => String(period) === event.target.value);
          if (chosen !== undefined) onChange(chosen);
        }}
      >
        {PERIODS.map((period) => (
          <option key={period} value={period}>
            Last {period} days
          </option>
        ))}
      </select>
    </label>
  );
}
