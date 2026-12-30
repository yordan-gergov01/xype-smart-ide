import { cssVariables } from '@xype/design-tokens';
import mark from '@xype/design-tokens/mark.png';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { Host } from '@/host/host.ts';
import type { Hub } from '@/hub/hub.ts';
import { useChanges } from '@/live/use-live.ts';
import type { PeriodDays } from '@/ui/period-picker.tsx';
import { BoardView } from '@/views/board.tsx';
import { CycleTimeView } from '@/views/cycle-time.tsx';
import { EvaluationView } from '@/views/evaluation.tsx';
import { SignIn } from '@/views/sign-in.tsx';
import { SpendingView } from '@/views/spending.tsx';

const ROUTES = [
  { hash: '#/board', name: 'Board' },
  { hash: '#/spending', name: 'Spending' },
  { hash: '#/cycle-time', name: 'Cycle time' },
  { hash: '#/evaluation', name: 'Evaluation' },
] as const;
type Route = (typeof ROUTES)[number];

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
  const route = useRoute();
  const { changes, live } = useChanges(hub);
  const [days, setDays] = useState<PeriodDays>(30);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.focus();
  }, []);
  useEffect(() => {
    document.title = `${route.name} · XYPE Factory`;
  }, [route]);
  const report = { hub, days, onDays: setDays };
  return (
    <>
      <header className="shell">
        <img src={mark} alt="XYPE Factory" width="28" height="28" />
        <Navigation current={route} />
        <LiveState live={live} />
        <button type="button" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      <main ref={main} tabIndex={-1}>
        {route.hash === '#/board' && <BoardView hub={hub} changes={changes.board} />}
        {route.hash === '#/spending' && <SpendingView {...report} changes={changes.spending} />}
        {route.hash === '#/cycle-time' && <CycleTimeView {...report} changes={changes.cycleTime} />}
        {route.hash === '#/evaluation' && (
          <EvaluationView {...report} changes={changes.evaluation} />
        )}
      </main>
    </>
  );
}

function LiveState({ live }: { readonly live: boolean | undefined }) {
  const words = live === undefined ? 'Connecting…' : 'Reconnecting…';
  return (
    <p className={live === true ? 'live' : 'live off'} role="status">
      {live === true ? 'Live' : words}
    </p>
  );
}

function Navigation({ current }: { readonly current: Route }) {
  return (
    <nav aria-label="Views">
      {ROUTES.map(({ hash, name }) => (
        <a
          key={hash}
          href={hash}
          aria-current={hash === current.hash ? 'page' : undefined}
          onClick={({ altKey, ctrlKey, metaKey, shiftKey }) => {
            // In the IDE the link alone does nothing: it only scrolls to such an element.
            if (!(altKey || ctrlKey || metaKey || shiftKey)) window.location.hash = hash;
          }}
        >
          {name}
        </a>
      ))}
    </nav>
  );
}

function useRoute(): Route {
  const hash = useSyncExternalStore(onHashChange, () => window.location.hash);
  return ROUTES.find((route) => route.hash === hash) ?? ROUTES[0];
}

function onHashChange(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
  };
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
