import { setTimeout as sleep } from 'node:timers/promises';

import { CodeHostError } from '#spine/errors.ts';
import { isRecord, type Fields } from '#spine/fields.ts';
import { GhCli, GITHUB, type GhOptions } from '#spine/gh-cli.ts';
import { FACTORY_LABEL } from '#spine/issues.ts';
import {
  markIn,
  MARKS,
  type KnownProposal,
  type ProposalDraft,
  type ProposalHost,
} from '#spine/proposal-host.ts';

const PAGE = 100;
const MAX_PAGES = 30;
const LOGIN = /^[A-Za-z0-9_-]{1,64}$/;
/** Only what is read below; an account's pull requests can have very long texts. */
const FIELDS =
  '[.[] | {number, title, user: {login: .user.login}, body: ((.body // "") | split("\\n") | ' +
  `map(select(${Object.values(MARKS)
    .map((mark) => `startswith("${mark}")`)
    .join(' or ')})) | last // ""), ` +
  'pull: (.pull_request != null)}]';
/** Workflows and bots add their labels after the issue was created. */
const LABEL_WAIT_MS = 5000;
const LIST = 'gh api (the issue list)';
const CREATE = 'gh api (the new issue)';

function unknownShape(what: string): never {
  throw new CodeHostError(`${what} printed an answer in an unknown shape`);
}

function labelsOf({ labels }: Fields): readonly unknown[] {
  if (!Array.isArray(labels)) return unknownShape(CREATE);
  return labels.map((label: unknown) => (isRecord(label) ? label.name : label));
}

/** The proposal an issue is, when `login` opened it with a mark; nothing for any other. */
function proposalIn(item: unknown, login: string): readonly KnownProposal[] {
  if (!isRecord(item) || typeof item.number !== 'number' || typeof item.title !== 'string') {
    return unknownShape(LIST);
  }
  const by = isRecord(item.user) ? item.user.login : undefined;
  if (typeof by !== 'string' || by.toLowerCase() !== login.toLowerCase()) return [];
  const mark = typeof item.body === 'string' ? markIn(item.body) : undefined;
  if (mark === undefined || item.pull === true) return [];
  return [{ number: item.number, title: item.title, ...mark }];
}

/** The GitHub adapter over the user's `gh`, always naming the host and the repository. */
export class GhProposalHost implements ProposalHost {
  readonly #gh: GhCli;
  readonly #labelWaitMs: number;

  constructor(options: GhOptions & { readonly labelWaitMs?: number }) {
    this.#labelWaitMs = options.labelWaitMs ?? LABEL_WAIT_MS;
    this.#gh = new GhCli(options, (message) => new CodeHostError(message));
  }

  get name(): string {
    return `${GITHUB}/${this.#gh.repo}`;
  }

  async known(signal: AbortSignal): Promise<readonly KnownProposal[]> {
    const login = await this.#login(signal);
    const found: KnownProposal[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const query = `creator=${login}&state=all&per_page=${String(PAGE)}&page=${String(page)}`;
      const path = `repos/${this.#gh.repo}/issues?${query}`;
      const list = await this.#api('GET', path, LIST, signal, { more: ['--jq', FIELDS] });
      if (!Array.isArray(list)) return unknownShape(LIST);
      for (const item of list) found.push(...proposalIn(item, login));
      if (list.length < PAGE) return found;
    }
    // Not knowing them all could open one a second time.
    throw new CodeHostError('the account opened too many issues to look for earlier proposals');
  }

  async create({ title, body }: ProposalDraft, signal: AbortSignal): Promise<{ url: string }> {
    const path = `repos/${this.#gh.repo}/issues`;
    const answer = await this.#api('POST', path, CREATE, signal, { input: { title, body } });
    if (!isRecord(answer) || typeof answer.html_url !== 'string') return unknownShape(CREATE);
    const url = answer.html_url;
    const prefix = `https://${this.name}/issues/`.toLowerCase();
    if (!url.toLowerCase().startsWith(prefix) || !/\/\d+$/.test(url)) return unknownShape(CREATE);
    await this.#refuseLabel(url, signal);
    return { url };
  }

  /**
   * Closes an issue that an automation of the repository gave the factory's label: the intake
   * takes open issues only. Best effort, since a label can also come later.
   */
  async #refuseLabel(url: string, signal: AbortSignal): Promise<void> {
    await sleep(this.#labelWaitMs, undefined, { signal }).catch(() => {
      throw new CodeHostError(`stopped before ${url} was checked for the label ${FACTORY_LABEL}`);
    });
    const path = `repos/${this.#gh.repo}/issues/${url.split('/').at(-1) ?? ''}`;
    const now = await this.#api('GET', path, CREATE, signal).catch(() => {
      throw new CodeHostError(`${url} was created, but not checked for the label ${FACTORY_LABEL}`);
    });
    if (!isRecord(now)) return unknownShape(CREATE);
    const names = labelsOf(now).map((name) => String(name).toLowerCase());
    if (!names.includes(FACTORY_LABEL)) return;
    const labelled = `${url} got the label ${FACTORY_LABEL} by itself`;
    await this.#api('PATCH', path, CREATE, signal, { input: { state: 'closed' } }).catch(() => {
      throw new CodeHostError(`${labelled} and could NOT be closed: take the label off now`);
    });
    throw new CodeHostError(`${labelled} and was closed; find out what adds it`);
  }

  async #login(signal: AbortSignal): Promise<string> {
    const what = 'gh api (the account)';
    const answer = await this.#api('GET', 'user', what, signal);
    const login = isRecord(answer) ? answer.login : undefined;
    return typeof login === 'string' && LOGIN.test(login) ? login : unknownShape(what);
  }

  #api(
    method: string,
    path: string,
    what: string,
    signal: AbortSignal,
    { input, more = [] }: { readonly input?: unknown; readonly more?: readonly string[] } = {},
  ): Promise<unknown> {
    const args = ['api', '--hostname', GITHUB, '--method', method, path, ...more];
    return this.#gh.json(args, signal, { what, ...(input !== undefined && { input }) });
  }
}
