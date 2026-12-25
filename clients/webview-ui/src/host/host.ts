import type { ThemeName } from '@xype/design-tokens';

import type { Hub } from '@/hub/hub.ts';

/**
 * Where the dashboard runs: a browser tab now, an IDE webview in slice 5.4. A host decides
 * how the hub is reached and who picks the theme; everything above it is the same
 * (ADR-0046, ADR-0051).
 */
export interface Host {
  readonly hub: Hub;
  /** Calls back with the theme now and whenever it changes; returns the unsubscribe. */
  watchTheme(apply: (theme: ThemeName) => void): () => void;
}
