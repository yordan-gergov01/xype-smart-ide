import type { CodeHost, HostFacts, PullDraft, PullRequest, PushRequest } from '#spine/code-host.ts';
import { CodeHostError } from '#spine/errors.ts';

export interface MemoryHostOptions {
  /** Commits on the default branch; undefined holds every commit. */
  readonly published?: readonly string[];
  readonly broken?: boolean;
  readonly facts?: Partial<HostFacts>;
}

/** The in-memory `CodeHost`: branches, evidence and pull requests in maps. */
export class MemoryCodeHost implements CodeHost {
  readonly name = 'github.com/sample/repo';
  readonly branches = new Map<string, string>();
  /** The evidence description per commit. */
  readonly evidence = new Map<string, string>();
  /** The result of the checks before the merge per commit. */
  readonly previews = new Map<string, { readonly passed: boolean; readonly description: string }>();
  readonly pulls: (PullDraft & { state: PullRequest['state'] })[] = [];
  /** The calls so far, by name. */
  readonly calls: string[] = [];
  readonly #options: MemoryHostOptions;
  /** Fails the next call of this name, once. */
  failNext: string | undefined;
  /** Does the next call of this name, but loses its answer, once. */
  loseNext: string | undefined;

  constructor(options: MemoryHostOptions = {}) {
    this.#options = options;
  }

  defaultBranch(): Promise<string> {
    return this.#answer('defaultBranch', () => 'master');
  }

  facts(): Promise<HostFacts> {
    const usual = { canWrite: true, issues: true, squash: true };
    return this.#answer('facts', () => ({ ...usual, ...this.#options.facts }));
  }

  contains(_branch: string, sha: string): Promise<boolean> {
    return this.#answer('contains', () => this.#options.published?.includes(sha) ?? true);
  }

  push({ branch, sha, known }: PushRequest): Promise<void> {
    return this.#answer('push', () => {
      const there = this.branches.get(branch);
      if (there !== undefined && there !== sha && !known.includes(there)) {
        throw new CodeHostError(`${branch} holds commits the factory did not push`);
      }
      this.branches.set(branch, sha);
    });
  }

  confirmEvidence(sha: string, description: string): Promise<void> {
    return this.#answer('confirmEvidence', () => {
      this.evidence.set(sha, description);
    });
  }

  reportPreview(sha: string, passed: boolean, description: string): Promise<void> {
    return this.#answer('reportPreview', () => {
      this.previews.set(sha, { passed, description });
    });
  }

  openPull(draft: PullDraft): Promise<PullRequest> {
    return this.#answer('openPull', () => {
      const at = this.pulls.findIndex((p) => p.branch === draft.branch && p.state === 'open');
      if (at !== -1) this.pulls[at] = { ...draft, state: 'open' };
      return this.#pull(at === -1 ? this.pulls.push({ ...draft, state: 'open' }) : at + 1);
    });
  }

  pull(number: number): Promise<PullRequest> {
    return this.#answer('pull', () => this.#pull(number));
  }

  merge(number: number, head: string): Promise<void> {
    return this.#answer('merge', () => {
      const { state, head: top } = this.#pull(number);
      if (state !== 'open' || top !== head) throw new CodeHostError('the host refused the merge');
      this.settle(number, 'merged');
    });
  }

  /** A person merges or closes the pull request on the host. */
  settle(number: number, state: 'merged' | 'closed'): void {
    const pull = this.pulls[number - 1];
    if (pull !== undefined) pull.state = state;
  }

  #pull(number: number): PullRequest {
    const pull = this.pulls[number - 1];
    if (pull === undefined) throw new CodeHostError('no such pull request');
    const url = `https://${this.name}/pull/${String(number)}`;
    return {
      number,
      url,
      head: this.branches.get(pull.branch) ?? '',
      into: pull.into,
      state: pull.state,
    };
  }

  #answer<T>(call: string, value: () => T): Promise<T> {
    this.calls.push(call);
    if (this.#options.broken === true || this.failNext === call) {
      this.failNext = undefined;
      return Promise.reject(new CodeHostError(`${call} failed`));
    }
    try {
      const answer = value();
      if (this.loseNext === call) {
        this.loseNext = undefined;
        return Promise.reject(new CodeHostError(`${call} lost its answer`));
      }
      return Promise.resolve(answer);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
