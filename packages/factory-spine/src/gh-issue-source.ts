import { GITHUB } from 'xype-config';

import { IssueSourceError } from '#spine/errors.ts';
import { isRecord } from '#spine/fields.ts';
import { GhCli, type GhOptions } from '#spine/gh-cli.ts';
import type { IssueRecord, IssueSource } from '#spine/issues.ts';

const LOGIN = /^[A-Za-z0-9-]{1,39}$/;

function record(value: unknown): IssueRecord {
  const bad = (): never => {
    throw new IssueSourceError('gh issue view printed an issue in an unknown shape');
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
  return { number, title, body, url, open: state === 'OPEN', labels: names, author: author.login };
}

/** The GitHub adapter over the user's `gh`, always naming the repository. */
export class GhIssueSource implements IssueSource {
  readonly #gh: GhCli;

  constructor(options: GhOptions) {
    this.#gh = new GhCli(options, (message) => new IssueSourceError(message));
  }

  async labelled(label: string, signal: AbortSignal): Promise<readonly number[]> {
    const args = ['issue', 'list', '--repo', `${GITHUB.host}/${this.#gh.repo}`, '--label', label];
    const list = await this.#gh.json(
      [...args, '--state', 'open', '--limit', String(GITHUB.maxWaitingIssues), '--json', 'number'],
      signal,
    );
    if (!Array.isArray(list)) throw new IssueSourceError('gh issue list printed no list');
    return list.map((item: unknown) => {
      const value = isRecord(item) ? item.number : undefined;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
        throw new IssueSourceError('gh issue list printed an unknown issue number');
      }
      return value;
    });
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
    throw new IssueSourceError(`${what} failed`);
  }

  async addLabel(label: string, about: string, signal: AbortSignal): Promise<void> {
    const input = { name: label, description: about, color: '5319e7' };
    const what = 'gh api (creating a label)';
    await this.#gh.json([...this.#labels(''), '--method', 'POST'], signal, { what, input });
  }

  #labels(rest: string): readonly string[] {
    return ['api', '--hostname', GITHUB.host, `repos/${this.#gh.repo}/labels${rest}`];
  }

  async get(issue: number, signal: AbortSignal): Promise<IssueRecord> {
    const fields = 'number,title,body,url,state,labels,author';
    const repo = `${GITHUB.host}/${this.#gh.repo}`;
    const args = ['issue', 'view', String(issue), '--repo', repo, '--json', fields];
    const found = record(await this.#gh.json(args, signal));
    // Also refuses a pull request, whose link has `/pull/`.
    // GitHub names owners and repositories without regard to case.
    const prefix = `https://${GITHUB.host}/${this.#gh.repo}/issues/`.toLowerCase();
    if (!found.url.toLowerCase().startsWith(prefix)) {
      throw new IssueSourceError('gh issue view answered for another repository or a pull request');
    }
    return found;
  }

  async canWrite(login: string, signal: AbortSignal): Promise<boolean> {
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
