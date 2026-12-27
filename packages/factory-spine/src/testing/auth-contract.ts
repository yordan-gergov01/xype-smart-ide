import { describe, expect, it } from 'vitest';

import type { ClaudeAuth } from '#spine/claude-auth.ts';
import { ClaudeAuthError } from '#spine/errors.ts';

export type AuthScenario = 'subscription' | 'api-key' | 'signed-out' | 'broken';

const live = (): AbortSignal => new AbortController().signal;

/** The behaviour every `ClaudeAuth` must have; `make` returns one in `scenario`. */
export function authContract(name: string, make: (scenario: AuthScenario) => ClaudeAuth): void {
  describe(`ClaudeAuth contract: ${name}`, () => {
    it('reports a subscription sign-in and whose it is', async () => {
      await expect(make('subscription').status(live())).resolves.toEqual({
        loggedIn: true,
        method: 'claude.ai',
        account: 'sample@example.invalid',
      });
    });

    it('reports an API-key sign-in by its method', async () => {
      await expect(make('api-key').status(live())).resolves.toEqual({
        loggedIn: true,
        method: 'api_key',
      });
    });

    it('reports a signed-out claude', async () => {
      await expect(make('signed-out').status(live())).resolves.toEqual({
        loggedIn: false,
        method: 'none',
      });
    });

    it('fails with ClaudeAuthError when claude cannot report', async () => {
      await expect(make('broken').status(live())).rejects.toBeInstanceOf(ClaudeAuthError);
    });

    it('fails with ClaudeAuthError when stopped first', async () => {
      const stop = new AbortController();
      stop.abort();
      await expect(make('subscription').status(stop.signal)).rejects.toBeInstanceOf(
        ClaudeAuthError,
      );
    });
  });
}
