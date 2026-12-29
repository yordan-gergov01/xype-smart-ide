import { GITHUB } from 'xype-config';

import {
  BRANCH,
  EVIDENCE_CHECK,
  PREVIEW_CHECK,
  SHA,
  type CodeHost,
  type HostFacts,
  type PullDraft,
  type PullRequest,
  type PushRequest,
} from '#spine/code-host.ts';
import { CodeHostError } from '#spine/errors.ts';
import { isRecord, type Fields } from '#spine/fields.ts';
import { envValue } from '#spine/find-program.ts';
import { GhCli, type GhOptions } from '#spine/gh-cli.ts';
import { ghCredentials, pushCommit, type PushTarget } from '#spine/push.ts';

/** How GitHub answers a merge its rules, or the state of the branch, do not allow. */
const REFUSED = new Set(['403', '405', '409', '422']);
/** What `gh` may need to find its own sign-in when git asks it. */
const SIGN_IN = ['GH_CONFIG_DIR', 'GH_TOKEN', 'GITHUB_TOKEN'];

export interface GhCodeHostOptions extends GhOptions {
  /** Where to push instead of the repository's https address (tests: a local folder). */
  readonly pushUrl?: string;
}

function fail(problem: string): never {
  throw new CodeHostError(problem);
}

function fields(value: unknown, what: string): Fields {
  return isRecord(value) ? value : fail(`gh ${what} printed an answer in an unknown shape`);
}

/** A text inside a part of a pull request, checked against its shape. */
function textOf(part: unknown, name: string, shape: RegExp): string {
  const value = isRecord(part) ? part[name] : undefined;
  if (typeof value !== 'string' || !shape.test(value)) fail(`gh named no usable ${name}`);
  return value;
}

/** The GitHub adapter: the REST API through the user's `gh`, and git for the push. */
export class GhCodeHost implements CodeHost {
  readonly name: string;
  readonly #gh: GhCli;
  readonly #target: PushTarget;

  constructor(options: GhCodeHostOptions) {
    this.#gh = new GhCli(options, (message) => new CodeHostError(message));
    this.name = `${GITHUB.host}/${options.repo}`;
    const env: Record<string, string> = { GH_PROMPT_DISABLED: '1' };
    for (const name of SIGN_IN) {
      const value = envValue(options.env, name);
      if (value !== undefined) env[name] = value;
    }
    const url = options.pushUrl ?? `https://${this.name}.git`;
    this.#target = { url, credentials: ghCredentials(options.executable), env };
  }

  async defaultBranch(signal: AbortSignal): Promise<string> {
    const found = fields(await this.#api('GET', '', signal), 'api').default_branch;
    if (typeof found !== 'string' || !BRANCH.test(found)) fail('gh named no usable default branch');
    return found;
  }

  async facts(signal: AbortSignal): Promise<HostFacts> {
    const found = fields(await this.#api('GET', '', signal), 'api');
    const mine = isRecord(found.permissions) ? found.permissions : {};
    return {
      canWrite: mine.push === true,
      issues: found.has_issues === true,
      // Left out for people who cannot see the setting: then only a refused merge tells.
      squash: found.allow_squash_merge !== false,
    };
  }

  async contains(branch: string, sha: string, signal: AbortSignal): Promise<boolean> {
    // The second page leaves out the changed files, which can be large.
    const path = `/compare/${encodeURIComponent(branch)}...${sha}?per_page=1&page=2`;
    // A commit GitHub does not know answers 404 and exit code 1.
    const answer = fields(await this.#api('GET', path, signal, { okCodes: [1] }), 'api');
    if (answer.status === '404') return false;
    if (!['ahead', 'behind', 'diverged', 'identical'].includes(String(answer.status))) {
      fail('gh api (comparing commits) failed (is gh signed in?)');
    }
    return answer.status === 'behind' || answer.status === 'identical';
  }

  push(request: PushRequest, signal: AbortSignal): Promise<void> {
    if (!SHA.test(request.sha) || !BRANCH.test(request.branch)) fail('not a commit and a branch');
    return pushCommit(request, this.#target, signal);
  }

  async confirmEvidence(sha: string, description: string, signal: AbortSignal): Promise<void> {
    const input = { state: 'success', context: EVIDENCE_CHECK, description };
    await this.#api('POST', `/statuses/${sha}`, signal, { input });
  }

  async reportPreview(
    sha: string,
    passed: boolean,
    description: string,
    signal: AbortSignal,
  ): Promise<void> {
    if (!SHA.test(sha)) fail('not a commit');
    const input = { state: passed ? 'success' : 'failure', context: PREVIEW_CHECK, description };
    await this.#api('POST', `/statuses/${sha}`, signal, { input });
  }

  async openPull(draft: PullDraft, signal: AbortSignal): Promise<PullRequest> {
    const { branch, into, title, body } = draft;
    const [owner = ''] = this.#gh.repo.split('/');
    const query = `state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&base=${encodeURIComponent(into)}`;
    const list = await this.#api('GET', `/pulls?${query}`, signal);
    if (!Array.isArray(list)) fail('gh api printed no list of pull requests');
    const [open] = list as unknown[];
    if (open !== undefined) {
      const path = `/pulls/${String(this.#pull(open).number)}`;
      return this.#pull(await this.#api('PATCH', path, signal, { input: { title, body } }));
    }
    const input = { title, body, head: branch, base: into };
    return this.#pull(await this.#api('POST', '/pulls', signal, { input }));
  }

  async pull(number: number, signal: AbortSignal): Promise<PullRequest> {
    return this.#pull(await this.#api('GET', `/pulls/${String(number)}`, signal));
  }

  async merge(number: number, head: string, signal: AbortSignal): Promise<void> {
    const input = { merge_method: 'squash', sha: head };
    const path = `/pulls/${String(number)}/merge`;
    // A refusal is an answer: JSON with a message and the status, and exit code 1.
    const call = { input, okCodes: [1] };
    const answer = fields(await this.#api('PUT', path, signal, call), 'api');
    if (answer.merged === true) return;
    const status = String(answer.status);
    if (!REFUSED.has(status))
      fail(`gh api (merging) failed (${/^\d{3}$/.exec(status)?.[0] ?? '?'})`);
    fail(
      `${this.name} refused the merge: its required checks have not passed, the branch moved ` +
        'or conflicts, or a rule forbids it; the pull request says which',
    );
  }

  #pull(value: unknown): PullRequest {
    const { number, html_url: url, state, merged_at: merged, head, base } = fields(value, 'api');
    if (typeof number !== 'number' || !Number.isSafeInteger(number)) fail('gh named no number');
    // GitHub names owners and repositories without regard to case.
    const expected = `https://${this.name}/pull/${String(number)}`;
    if (typeof url !== 'string' || url.toLowerCase() !== expected.toLowerCase()) {
      fail('gh answered for another repository');
    }
    const top = textOf(head, 'sha', SHA);
    const into = textOf(base, 'ref', BRANCH);
    const closed = typeof merged === 'string' ? 'merged' : 'closed';
    return { number, url, head: top, into, state: state === 'open' ? 'open' : closed };
  }

  #api(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    path: string,
    signal: AbortSignal,
    call: { readonly input?: unknown; readonly okCodes?: readonly number[] } = {},
  ): Promise<unknown> {
    const args = ['api', '--hostname', GITHUB.host, '--method', method];
    const what = `gh api (${method} ${path.split(/[/?]/)[1] ?? 'repository'})`;
    return this.#gh.json([...args, `repos/${this.#gh.repo}${path}`], signal, { ...call, what });
  }
}
