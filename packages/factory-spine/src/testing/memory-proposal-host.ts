import { CodeHostError } from '#spine/errors.ts';
import {
  fingerprintIn,
  type KnownProposal,
  type ProposalDraft,
  type ProposalHost,
} from '#spine/proposal-host.ts';

export interface StoredIssue extends ProposalDraft {
  readonly author: string;
}

export interface ProposalSetup {
  readonly issues?: readonly StoredIssue[];
  /** Every call fails, as without a sign-in. */
  readonly broken?: boolean;
  /** Labels the repository gives every new issue. */
  readonly autoLabels?: readonly string[];
}

/** The in-memory `ProposalHost` for the account `me`; `issues` holds what it was given. */
export class MemoryProposalHost implements ProposalHost {
  readonly name = 'github.com/sample/repo';
  readonly issues: StoredIssue[];
  readonly #setup: ProposalSetup;

  constructor(setup: ProposalSetup = {}) {
    this.#setup = setup;
    this.issues = [...(setup.issues ?? [])];
  }

  known(): Promise<readonly KnownProposal[]> {
    if (this.#setup.broken === true) return Promise.reject(new CodeHostError('broken'));
    const known = this.issues.flatMap(({ author, title, body }, i) => {
      const fingerprint = author === 'me' ? fingerprintIn(body) : undefined;
      return fingerprint === undefined ? [] : [{ number: i + 1, title, fingerprint }];
    });
    return Promise.resolve(known);
  }

  create({ title, body }: ProposalDraft): Promise<{ url: string }> {
    if (this.#setup.broken === true) return Promise.reject(new CodeHostError('broken'));
    this.issues.push({ title, body, author: 'me' });
    const url = `https://${this.name}/issues/${String(this.issues.length)}`;
    if (this.#setup.autoLabels?.includes('factory') === true) {
      return Promise.reject(new CodeHostError(`${url} got the label factory by itself`));
    }
    return Promise.resolve({ url });
  }
}
