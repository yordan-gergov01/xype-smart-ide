/** An issue the explorer opened on an earlier night. */
export interface KnownProposal {
  readonly number: number;
  readonly title: string;
  readonly fingerprint: string;
}

export interface ProposalDraft {
  readonly title: string;
  readonly body: string;
}

/**
 * Where proposals go: GitHub issues now, the inbox in Phase 6. A proposal never carries the
 * `factory` label; a person adds it.
 */
export interface ProposalHost {
  /** What the person is told, such as `github.com/owner/name`. */
  readonly name: string;
  /**
   * Every proposal the signed-in account opened, closed ones too: a person said no to those.
   * Never an issue of someone else, who could copy a mark to keep a problem quiet.
   */
  known(signal: AbortSignal): Promise<readonly KnownProposal[]>;
  /**
   * Opens one issue without labels. When the repository gives it the `factory` label by itself,
   * the issue is closed and CodeHostError says so.
   */
  create(draft: ProposalDraft, signal: AbortSignal): Promise<{ readonly url: string }>;
}

const MARK = /^Explorer-Finding: ([0-9a-f]{16})$/gm;

/** The last line of a proposal; the agent's text stands above it. */
export const markOf = (fingerprint: string): string => `Explorer-Finding: ${fingerprint}`;

export function fingerprintIn(body: string): string | undefined {
  return [...body.replaceAll('\r\n', '\n').matchAll(MARK)].at(-1)?.[1];
}
