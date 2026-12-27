/** Who proposed: the explorer from pages, the retro from the factory's own jobs. */
export type ProposalKind = 'explorer' | 'retro';

/** An issue the factory opened earlier. */
export interface KnownProposal {
  readonly kind: ProposalKind;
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

/** How the last line of each kind of proposal begins. */
export const MARKS: Readonly<Record<ProposalKind, string>> = {
  explorer: 'Explorer-Finding: ',
  retro: 'Retro-Proposal: ',
};
const KINDS = ['explorer', 'retro'] as const satisfies readonly ProposalKind[];
const MARK = new RegExp(`^(${KINDS.map((kind) => MARKS[kind]).join('|')})([0-9a-f]{16})$`, 'gm');

/** The last line of a proposal; the agent's text stands above it. */
export const markOf = (kind: ProposalKind, fingerprint: string): string =>
  `${MARKS[kind]}${fingerprint}`;

/** The last mark of any kind, so text quoted above it cannot name another proposal. */
export function markIn(body: string): Pick<KnownProposal, 'kind' | 'fingerprint'> | undefined {
  const [, begin, fingerprint] = [...body.replaceAll('\r\n', '\n').matchAll(MARK)].at(-1) ?? [];
  const kind = KINDS.find((known) => MARKS[known] === begin);
  return kind === undefined || fingerprint === undefined ? undefined : { kind, fingerprint };
}

/** The proposals of one kind. */
export const ofKind = (
  known: readonly KnownProposal[],
  kind: ProposalKind,
): readonly KnownProposal[] => known.filter((proposal) => proposal.kind === kind);
