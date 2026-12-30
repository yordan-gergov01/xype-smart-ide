import { cssVariables } from '@xype/design-tokens';
import mark from '@xype/design-tokens/mark.png';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { Host } from '@/host/host.ts';
import type { Hub } from '@/hub/hub.ts';
import { useChanges, type Changes } from '@/live/use-live.ts';
import { goTo, useAddress, type Address, type View } from '@/ui/address.ts';
import { To } from '@/ui/link.tsx';
import type { PeriodDays } from '@/ui/period-picker.tsx';
import { BoardView } from '@/views/board.tsx';
import { CycleTimeView } from '@/views/cycle-time.tsx';
import { EvaluationView } from '@/views/evaluation.tsx';
import { JobView } from '@/views/job.tsx';
import { JobsView } from '@/views/jobs.tsx';
import { SignIn } from '@/views/sign-in.tsx';
import { SpendingView } from '@/views/spending.tsx';
import { SystemView } from '@/views/system.tsx';

const NAMES: Readonly<Record<View, string>> = {
  board: 'Board',
  spending: 'Spending',
  'cycle-time': 'Cycle time',
  evaluation: 'Evaluation',
  system: 'System',
  jobs: 'Jobs',
  job: 'Job',
};
/** The other views are reached from these. */
const IN_NAVIGATION = ['board', 'spending', 'cycle-time', 'evaluation', 'system'] as const;

export function App({ host }: { readonly host: Host }) {
  const { hub } = host;
  useTheme(host);
  const subscribe = useCallback((changed: () => void) => hub.onSession(changed), [hub]);
  const signedIn = useSyncExternalStore(subscribe, () => hub.signedIn());
  // Stays true when the hub ends the session, and only then.
  const [expected, setExpected] = useState(() => hub.signedIn());
  if (!signedIn) {
    return (
      <main>
        <SignIn
          hub={hub}
          ended={expected}
          note={host.sessionNote}
          onSignedIn={() => {
            setExpected(true);
          }}
        />
      </main>
    );
  }
  const signOut = () => {
    setExpected(false);
    hub.signOut();
  };
  return <Dashboard hub={hub} onSignOut={signOut} />;
}

function Dashboard({ hub, onSignOut }: { readonly hub: Hub; readonly onSignOut: () => void }) {
  const address = useAddress();
  const { changes, live } = useChanges(hub);
  const main = useRef<HTMLElement>(null);
  // The link that was followed is gone with the view it stood in.
  const place = `${address.view} ${address.id ?? ''} ${address.asked.after ?? ''}`;
  useEffect(() => {
    main.current?.focus();
  }, [place]);
  useEffect(() => {
    document.title = `${NAMES[address.view]} · XYPE Factory`;
  }, [address.view]);
  return (
    <>
      <header className="shell">
        <img src={mark} alt="XYPE Factory" width="28" height="28" />
        <Navigation current={address} />
        <LiveState live={live} />
        <button type="button" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      <main ref={main} tabIndex={-1}>
        <Shown hub={hub} address={address} changes={changes} />
      </main>
    </>
  );
}

interface ShownProps {
  readonly hub: Hub;
  readonly address: Address;
  readonly changes: Changes;
}

function Shown({ hub, address, changes }: ShownProps) {
  const { view, days } = address;
  const onDays = (chosen: PeriodDays) => {
    goTo({ view, days: chosen });
  };
  const report = { hub, days, onDays };
  const asked = { hub, address, onAddress: ask };
  switch (view) {
    case 'board':
      return <BoardView hub={hub} changes={changes.board} />;
    case 'spending':
      return <SpendingView {...report} changes={changes.spending} />;
    case 'cycle-time':
      return <CycleTimeView {...report} changes={changes.cycleTime} />;
    case 'evaluation':
      return <EvaluationView {...asked} changes={changes.evaluation} />;
    case 'system':
      return <SystemView {...asked} changes={changes.system} />;
    case 'jobs':
      return <JobsView {...asked} changes={changes.jobs} />;
    case 'job':
      return <JobView {...asked} changes={changes.jobs} />;
  }
}

/** Another question to the same view. */
function ask({ view, days, asked }: Address): void {
  goTo({ view, days, asked });
}

function LiveState({ live }: { readonly live: boolean | undefined }) {
  const words = live === undefined ? 'Connecting…' : 'Reconnecting…';
  return (
    <p className={live === true ? 'live' : 'live off'} role="status">
      {live === true ? 'Live' : words}
    </p>
  );
}

function Navigation({ current }: { readonly current: Address }) {
  return (
    <nav aria-label="Views">
      {IN_NAVIGATION.map((view) => (
        <To
          key={view}
          address={view === 'board' ? { view } : { view, days: current.days }}
          current={view === current.view}
        >
          {NAMES[view]}
        </To>
      ))}
    </nav>
  );
}

/** Set from the script: the content security policy allows no inline styles in the page. */
function useTheme(host: Host): void {
  useEffect(
    () =>
      host.watchTheme((theme) => {
        document.documentElement.style.cssText = `${cssVariables(theme)}\ncolor-scheme: ${theme};`;
      }),
    [host],
  );
}
