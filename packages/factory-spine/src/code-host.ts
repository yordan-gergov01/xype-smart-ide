import { FactoryError } from '#spine/errors.ts';
import { isRecord, onlyKeys } from '#spine/fields.ts';

/** The status the required check asks for on a factory pull request (ADR-0044). */
export const EVIDENCE_CHECK = 'factory/evidence';

/** The status of the checks before the merge; information, never a required check (ADR-0056). */
export const PREVIEW_CHECK = 'factory/preview';

export const SHA = /^[0-9a-f]{40}$/;
export const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;

export interface PullRequest {
  readonly number: number;
  readonly url: string;
  /** The commit at the top of its branch. */
  readonly head: string;
  /** The branch it goes into. */
  readonly into: string;
  readonly state: 'open' | 'closed' | 'merged';
}

/** What the repository lets this person and the factory do. */
export interface HostFacts {
  /** The person can push, so the factory can publish and issues of theirs are admitted. */
  readonly canWrite: boolean;
  readonly issues: boolean;
  /** Pull requests can be merged as one commit, the only way `merge` does it. */
  readonly squash: boolean;
}

export interface PushRequest {
  /** The project folder, whose repository holds the commit. */
  readonly repository: string;
  readonly sha: string;
  readonly branch: string;
  /** Commits the factory pushed to this branch before; it replaces only these. */
  readonly known: readonly string[];
}

export interface PullDraft {
  readonly branch: string;
  readonly into: string;
  readonly title: string;
  readonly body: string;
}

/**
 * Where the finished work goes: GitHub through `gh` and git. Every call may be repeated
 * after a crash and then changes nothing more; all fail with CodeHostError.
 */
export interface CodeHost {
  /** The host and repository, for the person: `github.com/owner/name`. */
  readonly name: string;
  defaultBranch(signal: AbortSignal): Promise<string>;
  facts(signal: AbortSignal): Promise<HostFacts>;
  /** The branch on the host holds this commit. */
  contains(branch: string, sha: string, signal: AbortSignal): Promise<boolean>;
  /** Refused when the branch holds a commit that is not in `known`. */
  push(request: PushRequest, signal: AbortSignal): Promise<void>;
  /** Marks the commit's evidence as complete (EVIDENCE_CHECK). */
  confirmEvidence(sha: string, description: string, signal: AbortSignal): Promise<void>;
  /** Shows on the commit how the checks before the merge ended (PREVIEW_CHECK). */
  reportPreview(
    sha: string,
    passed: boolean,
    description: string,
    signal: AbortSignal,
  ): Promise<void>;
  /** Opens the pull request, or gives the open one of that branch this title and body. */
  openPull(draft: PullDraft, signal: AbortSignal): Promise<PullRequest>;
  pull(number: number, signal: AbortSignal): Promise<PullRequest>;
  /**
   * Merges the pull request as one commit, only while `head` is still the top of its branch.
   * The host's own rules (required checks, reviews) still decide.
   */
  merge(number: number, head: string, signal: AbortSignal): Promise<void>;
}

/**
 * The job's base must already be on the host's default branch. Otherwise the pull request
 * would publish commits of the person's that no stage looked at.
 */
export async function requirePublishedBase(
  host: CodeHost,
  sha: string,
  signal: AbortSignal,
): Promise<string> {
  const branch = await host.defaultBranch(signal);
  if (await host.contains(branch, sha, signal)) return branch;
  throw new FactoryError(
    `the base commit ${sha.slice(0, 12)} is not on ${branch} at ${host.name}; publish it there, ` +
      'or start the job from a commit that is',
  );
}

/** The job file with the pull request the spine opened. */
export const PULL_FILE = 'pull.json';

export type OpenedPull = Omit<PullRequest, 'state'>;

export function parsePull(text: string): OpenedPull {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (isRecord(value) && onlyKeys(value, ['number', 'url', 'head', 'into'])) {
    const { number, url, head, into } = value;
    const numbered = typeof number === 'number' && Number.isSafeInteger(number) && number > 0;
    if (numbered && matches(url, LINK) && matches(head, SHA) && matches(into, BRANCH)) {
      return { number, url, head, into };
    }
  }
  throw new FactoryError(`${PULL_FILE} is not what the factory wrote`);
}

const LINK = /^https:\/\/[A-Za-z0-9.-]+(?:\/[A-Za-z0-9._-]+)+$/;
const matches = (value: unknown, shape: RegExp): value is string =>
  typeof value === 'string' && shape.test(value);
