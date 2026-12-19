import type { AuthStatus, ClaudeAuth } from '#spine/claude-auth.ts';
import { ClaudeAuthError } from '#spine/errors.ts';

/** A sign-in reported in-process; it passes the same contract as `ClaudeCliAuth`. */
export class FakeClaudeAuth implements ClaudeAuth {
  readonly #status: AuthStatus | 'broken';

  constructor(status: AuthStatus | 'broken') {
    this.#status = status;
  }

  status(signal: AbortSignal): Promise<AuthStatus> {
    if (signal.aborted || this.#status === 'broken') {
      return Promise.reject(new ClaudeAuthError('claude could not report its sign-in'));
    }
    return Promise.resolve(this.#status);
  }
}
