import type { GitHubAccess } from '#spine/gh-login.ts';

export const SAMPLE_CODE = 'ABCD-1234';

/** GitHub's sign-in in memory: shows its code, then waits for `accept`. */
export class FakeGitHubAccess implements GitHubAccess {
  #in: boolean;
  /** Whether the person says yes on GitHub's page. */
  readonly #accepts: boolean | 'never answers';

  constructor(signedIn: boolean, accepts: boolean | 'never answers' = true) {
    this.#in = signedIn;
    this.#accepts = accepts;
  }

  signedIn(): Promise<boolean> {
    return Promise.resolve(this.#in);
  }

  signIn(show: (code: string) => void, signal: AbortSignal): Promise<boolean> {
    show(SAMPLE_CODE);
    if (this.#accepts !== 'never answers') {
      this.#in ||= this.#accepts;
      return Promise.resolve(this.#accepts);
    }
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((done) => {
      signal.addEventListener('abort', () => {
        done(false);
      });
    });
  }
}
