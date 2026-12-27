import type { ThemeName } from '@xype/design-tokens';

import type { Hub } from '@/hub/hub.ts';

/**
 * Where the dashboard runs: a browser tab, or a tab of the IDE. A host decides
 * how the hub is reached and who picks the theme; everything above it is the same
 * (ADR-0046, ADR-0051).
 */
export interface Host {
  readonly hub: Hub;
  /** How long a sign-in lasts here, in a sentence for the person. */
  readonly sessionNote: string;
  /** Calls back with the theme now and whenever it changes; returns the unsubscribe. */
  watchTheme(apply: (theme: ThemeName) => void): () => void;
}
