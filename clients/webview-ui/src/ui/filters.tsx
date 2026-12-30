import { STAGES } from '@/hub/hub.ts';
import { AGENTS } from '@/hub/reports.ts';
import { without, type Filter, type Params } from '@/hub/params.ts';
import { named, STAGE_NAMES } from './format.ts';

const NAMES: Readonly<Record<Filter, string>> = {
  repository: 'Project',
  ending: 'Ended',
  agent: 'Agent',
  model: 'Model',
  stage: 'Stage',
};

interface FiltersProps {
  readonly shown: readonly Filter[];
  readonly asked: Params;
  /** The projects and models there are. */
  readonly choices: { readonly repository: readonly string[]; readonly model: readonly string[] };
  readonly onAsk: (asked: Params) => void;
}

export function Filters({ shown, asked, choices, onAsk }: FiltersProps) {
  const options: Readonly<Record<Filter, readonly string[]>> = {
    ...choices,
    ending: ['merged', 'rejected'],
    agent: AGENTS,
    stage: STAGES,
  };
  return (
    <div className="filters" role="group" aria-label="Filters">
      {shown.map((filter) => {
        const value = asked[filter] ?? '';
        const known = options[filter];
        return (
          <label key={filter}>
            {NAMES[filter]}
            <select
              value={value}
              onChange={(event) => {
                const chosen = event.target.value;
                onAsk(chosen === '' ? without(asked, filter) : { ...asked, [filter]: chosen });
              }}
            >
              <option value="">All</option>
              {/* What a link asks for stays in sight, also when this period has none of it. */}
              {[...(value === '' || known.includes(value) ? [] : [value]), ...known].map((word) => (
                <option key={word} value={word}>
                  {labelOf(filter, word)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {shown.some((filter) => asked[filter] !== undefined) && (
        <button
          type="button"
          onClick={() => {
            // The button goes away with the filters; keyboard focus must not go with it.
            document.querySelector('main')?.focus();
            onAsk({});
          }}
        >
          Clear filters
        </button>
      )}
    </div>
  );
}

function labelOf(filter: Filter, word: string): string {
  if (filter === 'stage')
    return STAGES.flatMap((s) => (s === word ? STAGE_NAMES[s] : []))[0] ?? word;
  if (filter === 'ending') return word === 'merged' ? 'Merged' : 'Refused or cancelled';
  return filter === 'agent' ? named(word) : word;
}
