import { GITHUB, JOBS, TRIAGE } from 'xype-config';

import { InboundSourceError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import { GhCli, type GhOptions } from '#spine/gh-cli.ts';
import type { InboundEvent, InboundReport, UnsortedReports } from '#spine/inbound.ts';
import type { IssueSource } from '#spine/issues.ts';

const NUMBER = /^[1-9][0-9]{0,9}$/;
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;

function reportOf(value: unknown): InboundReport {
  const bad = (): never => {
    throw new InboundSourceError('gh issue view printed an issue in an unknown shape');
  };
  if (!isRecord(value)) return bad();
  const { number, title, body, url, state, labels, author } = value;
  if (typeof number !== 'number' || !Number.isSafeInteger(number)) return bad();
  if (typeof title !== 'string' || typeof body !== 'string' || typeof url !== 'string') {
    return bad();
  }
  if (!Array.isArray(labels) || !isRecord(author) || typeof author.login !== 'string') {
    return bad();
  }
  const names = labels.map((label: unknown) =>
    isRecord(label) && typeof label.name === 'string' ? label.name : bad(),
  );
  const open = state === 'OPEN';
  return { ref: String(number), title, body, url, open, labels: names, author: author.login };
}

/** The GitHub adapter over the user's `gh`, always naming the repository. */
export class GhIssueSource implements IssueSource {
  readonly name = GITHUB.source;
  readonly #gh: GhCli;

  constructor(options: GhOptions) {
    this.#gh = new GhCli(options, (message) => new InboundSourceError(message));
  }

  /** The open issues with the factory's label, the oldest first. */
  async waiting(signal: AbortSignal): Promise<readonly InboundEvent[]> {
    const repo = `${GITHUB.host}/${this.#gh.repo}`;
    const args = ['issue', 'list', '--repo', repo, '--label', JOBS.label];
    const list = await this.#gh.json(
      [...args, '--state', 'open', '--limit', String(GITHUB.maxWaitingIssues), '--json', 'number'],
      signal,
    );
    if (!Array.isArray(list)) throw new InboundSourceError('gh issue list printed no list');
    const numbers = list.map((item: unknown) => {
      const value = isRecord(item) ? item.number : undefined;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
        throw new InboundSourceError('gh issue list printed an unknown issue number');
      }
      return value;
    });
    return numbers.sort((a, b) => a - b).map((n) => ({ source: this.name, ref: String(n) }));
  }

  async unsorted(signal: AbortSignal): Promise<UnsortedReports> {
    const repo = `${GITHUB.host}/${this.#gh.repo}`;
    const list = await this.#gh.json(
      [
        ...['issue', 'list', '--repo', repo, '--state', 'open'],
        ...['--search', `-label:${JOBS.label} sort:updated-desc`],
        ...['--limit', String(TRIAGE.maxListed), '--json', 'number,updatedAt,labels'],
      ],
      signal,
    );
    const bad = (): never => {
      throw new InboundSourceError('gh issue list printed an issue in an unknown shape');
    };
    if (!Array.isArray(list)) return bad();
    const reports = list.flatMap((item: unknown) => {
      const { number, updatedAt, labels } = isRecord(item) ? item : {};
      if (typeof number !== 'number' || typeof updatedAt !== 'string' || !Array.isArray(labels)) {
        return bad();
      }
      // GitHub's search can be behind a label that was just given.
      const inside = labels.some((label) => isRecord(label) && label.name === JOBS.label);
      return inside ? [] : [{ ref: String(number), changed: updatedAt }];
    });
    return { reports, complete: list.length < TRIAGE.maxListed };
  }

  async hasLabel(label: string, signal: AbortSignal): Promise<boolean> {
    const path = this.#labels(`/${encodeURIComponent(label)}`);
    const what = 'gh api (reading a label)';
    // A label GitHub does not know answers 404 as JSON, and exit code 1.
    const answer = await this.#gh.json([...path, '--method', 'GET'], signal, {
      what,
      okCodes: [1],
    });
    if (isRecord(answer) && answer.status === '404') return false;
    if (isRecord(answer) && typeof answer.name === 'string') return true;
    throw new InboundSourceError(`${what} failed`);
  }

  async addLabel(label: string, about: string, signal: AbortSignal): Promise<void> {
    const input = { name: label, description: about, color: '5319e7' };
    const what = 'gh api (creating a label)';
    await this.#gh.json([...this.#labels(''), '--method', 'POST'], signal, { what, input });
  }

  #labels(rest: string): readonly string[] {
    return ['api', '--hostname', GITHUB.host, `repos/${this.#gh.repo}/labels${rest}`];
  }

  async read(ref: string, signal: AbortSignal): Promise<InboundReport> {
    // `gh` would also take a link or a branch here.
    if (!NUMBER.test(ref)) throw new InboundSourceError('GitHub has only issues with a number');
    const fields = 'number,title,body,url,state,labels,author';
    const repo = `${GITHUB.host}/${this.#gh.repo}`;
    const args = ['issue', 'view', ref, '--repo', repo, '--json', fields];
    const found = reportOf(await this.#gh.json(args, signal));
    // Also refuses a pull request, whose link has `/pull/`.
    // GitHub names owners and repositories without regard to case.
    const prefix = `https://${GITHUB.host}/${this.#gh.repo}/issues/`.toLowerCase();
    if (!found.url.toLowerCase().startsWith(prefix)) {
      throw new InboundSourceError(
        'gh issue view answered for another repository or a pull request',
      );
    }
    return found;
  }

  /** Whoever can write to the repository: write, maintain or admin. */
  async mayStart(login: string, signal: AbortSignal): Promise<boolean> {
    // A bot's login (`app/…`) or anything else unusual is never a writer.
    if (!LOGIN.test(login)) return false;
    const path = `repos/${this.#gh.repo}/collaborators/${login}/permission`;
    const args = ['api', '--hostname', GITHUB.host, path];
    const what = 'gh api (the permission check)';
    const answer = await this.#gh.json(args, signal, { what });
    const permission = isRecord(answer) ? answer.permission : undefined;
    return permission === 'admin' || permission === 'write';
  }
}
