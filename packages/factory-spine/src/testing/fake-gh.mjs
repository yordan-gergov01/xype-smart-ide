// A stand-in for `gh`, run as `node fake-gh.mjs <args>`. It answers `issue list`,
// `issue view` and `api repos/<repo>/collaborators/<login>/permission` from the JSON file
// named by FAKE_GH_DATA ({ repo, issues: [gh issue objects], writers: [logins], broken }).
// For the code host it also answers, on that repository, `repos/<repo>`, `compare`,
// `statuses`, `labels` and `pulls` (list, create, change, read, merge), and keeps `pulls` and `statuses` in
// the same file; a pull request's head is read from the bare repository `remote`. A commit
// outside `published` answers 404 as `gh` does: JSON on stdout, exit code 1.
// Every call must name the host github.com. It refuses GH_HOST and GH_REPO (the adapter strips them) and a missing
// GH_PROMPT_DISABLED, appends each call's arguments and working folder to FAKE_GH_LOG when
// set, and never touches the network.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * @typedef {{ number: number, state: string, labels: { name: string }[] }} GhIssue
 * @typedef {{ number: number, title: string, body: string, head: string, base: string, state: string, merged_at: string | null }} GhPull
 * @typedef {{ title: string, body: string, author: string, labels?: string[], state?: string }} GhProposal
 * @typedef {{ repo: string, proposals?: GhProposal[], autoLabels?: string[], issues: GhIssue[], writers: string[], broken: boolean, published?: string[], remote?: string, pulls?: GhPull[], statuses?: Record<string, unknown>[], labels?: string[], settings?: Record<string, unknown> }} Data
 */

const args = process.argv.slice(2);

/** @param {string} name */
function option(name) {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

/** @param {unknown} value */
function print(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  return 0;
}

/** @param {Data} data */
function issueCommand(data) {
  if (option('--repo') !== `github.com/${data.repo}`) return 4;
  if (args[1] === 'list') {
    const label = option('--label');
    const open = data.issues.filter((i) => i.state === 'OPEN');
    if (label === undefined) {
      if (option('--search') !== '-label:factory sort:updated-desc') return 4;
      // All of them, as when GitHub's search has not heard of a label yet.
      return print(
        open
          .slice(0, Number(option('--limit')))
          .map(({ number, labels }) => ({ number, labels, updatedAt: '2026-12-30T10:00:00Z' })),
      );
    }
    const labelled = open.filter((i) => i.labels.some((l) => l.name === label));
    return print(labelled.map((i) => ({ number: i.number })));
  }
  const issue = data.issues.find((i) => String(i.number) === args[2]);
  if (args[1] !== 'view' || issue === undefined) return 1;
  return print({ ...issue, comments: [] });
}

/** @param {Data} data */
function save(data) {
  writeFileSync(process.env.FAKE_GH_DATA ?? '', JSON.stringify(data));
}

/** The JSON body of a call, from the file it names. */
function input() {
  return JSON.parse(readFileSync(option('--input') ?? '', 'utf8'));
}

/** @param {Data} data @param {GhPull} pull */
function pullShape(data, pull) {
  const sha = readFileSync(join(data.remote ?? '', 'refs', 'heads', pull.head), 'utf8').trim();
  const url = `https://github.com/${data.repo}/pull/${pull.number}`;
  return { ...pull, html_url: url, head: { ref: pull.head, sha }, base: { ref: pull.base } };
}

function notFound() {
  print({ message: 'Not Found', status: '404' });
  return 1;
}

/** @param {Data} data @param {URL} url */
function listPulls(data, url) {
  const [, branch] = (url.searchParams.get('head') ?? '').split(':');
  const open = (data.pulls ?? []).filter((p) => p.state === 'open' && p.head === branch);
  return print(open.map((p) => pullShape(data, p)));
}

/** @param {Data} data @param {number} number */
function mergePull(data, number) {
  const pull = data.pulls?.find((p) => p.number === number);
  if (pull === undefined) return notFound();
  const { sha, merge_method } = input();
  if (
    pull.state !== 'open' ||
    merge_method !== 'squash' ||
    pullShape(data, pull).head.sha !== sha
  ) {
    print({ message: 'Head branch was modified', status: '409' });
    return 1;
  }
  Object.assign(pull, { state: 'closed', merged_at: '2026-12-23T00:00:00Z' });
  save(data);
  return print({ merged: true });
}

/** @param {Data} data @param {URL} url @param {string} method */
function pullsCommand(data, url, method) {
  const pulls = (data.pulls ??= []);
  const number = Number(/^\/pulls\/(\d+)$/.exec(url.pathname)?.[1] ?? 0);
  if (number === 0 && method === 'GET') return listPulls(data, url);
  if (number === 0) {
    pulls.push({ ...input(), number: pulls.length + 1, state: 'open', merged_at: null });
  }
  const pull = number === 0 ? pulls.at(-1) : pulls.find((p) => p.number === number);
  if (pull === undefined) return notFound();
  if (method === 'PATCH') Object.assign(pull, input());
  save(data);
  return print(pullShape(data, pull));
}

/** @param {Data} data @param {URL} url */
function pullRoutes(data, url) {
  const method = option('--method') ?? '';
  const merged = /^\/pulls\/(\d+)\/merge$/.exec(url.pathname)?.[1];
  if (merged !== undefined && method === 'PUT') return mergePull(data, Number(merged));
  return pullsCommand(data, url, method);
}

/** @param {Data} data @param {string} sha */
function statusCommand(data, sha) {
  (data.statuses ??= []).push({ sha, ...input() });
  save(data);
  return print({ id: 1 });
}

/** @param {Data} data @param {GhProposal} issue @param {number} index */
function issueShape(data, { title, body, author, labels = [] }, index) {
  const number = index + 1;
  const url = `https://github.com/${data.repo}/issues/${number}`;
  const named = labels.map((name) => ({ name }));
  return { number, title, body, html_url: url, user: { login: author }, labels: named };
}

/**
 * The issues of the REST API: listed by creator, and created by the account `me`.
 * @param {Data} data @param {URL} url @param {string} method
 */
function issuesCommand(data, url, method) {
  const all = (data.proposals ??= []);
  if (method === 'POST') {
    const issue = { ...input(), author: 'me', labels: data.autoLabels ?? [] };
    save({ ...data, proposals: [...all, issue] });
    // As on GitHub, an automation's label is not in this answer yet.
    return print({ ...issueShape(data, issue, all.length), labels: [] });
  }
  if (url.searchParams.get('state') !== 'all') return 2;
  const size = Number(url.searchParams.get('per_page'));
  const from = (Number(url.searchParams.get('page')) - 1) * size;
  const own = all
    .map((issue, i) => issueShape(data, issue, i))
    .filter((issue) => issue.user.login === url.searchParams.get('creator'));
  return print(own.slice(from, from + size));
}

/** @param {Data} data @param {number} number @param {string} method */
function issueByNumber(data, number, method) {
  const issue = data.proposals?.[number - 1];
  if (issue === undefined) return notFound();
  if (method === 'PATCH') Object.assign(issue, input());
  save(data);
  return print(issueShape(data, issue, number - 1));
}

/** @param {Data} data @param {URL} url @param {string} method */
function itemsCommand(data, url, method) {
  if (url.pathname === '/issues') return issuesCommand(data, url, method);
  const number = Number(/^\/issues\/(\d+)$/.exec(url.pathname)?.[1] ?? 0);
  if (number > 0) return issueByNumber(data, number, method);
  return url.pathname.startsWith('/pulls') ? pullRoutes(data, url) : 2;
}

/** @param {Data} data @param {string} path */
function labelCommand(data, path) {
  const known = (data.labels ??= data.issues.flatMap((i) => i.labels.map((l) => l.name)));
  if (option('--method') === 'GET') {
    const name = path.slice('/labels/'.length);
    return known.includes(name) ? print({ name }) : notFound();
  }
  const { name } = input();
  known.push(name);
  save(data);
  return print({ name });
}

/** @param {Data} data @param {string} path */
function hostCommand(data, path) {
  const url = new URL(`https://api.invalid${path}`);
  if (path === '') {
    const settings = { has_issues: true, allow_squash_merge: true, permissions: { push: true } };
    return print({ default_branch: 'master', ...settings, ...data.settings });
  }
  if (path.startsWith('/labels')) return labelCommand(data, path);
  const compared = /^\/compare\/master\.\.\.([0-9a-f]{40})$/.exec(url.pathname)?.[1];
  if (compared !== undefined) {
    return data.published?.includes(compared) ? print({ status: 'behind' }) : notFound();
  }
  const sha = /^\/statuses\/([0-9a-f]{40})$/.exec(url.pathname)?.[1];
  if (sha !== undefined) return statusCommand(data, sha);
  return itemsCommand(data, url, option('--method') ?? '');
}

/** @param {Data} data */
function apiCommand(data) {
  if (option('--hostname') !== 'github.com') return 4;
  if (args.includes('user')) return print({ login: 'me' });
  const path = args.find((arg) => arg.startsWith('repos/')) ?? '';
  if (option('--method') !== undefined && path.startsWith(`repos/${data.repo}`)) {
    return hostCommand(data, path.slice(`repos/${data.repo}`.length));
  }
  const match = /^repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(path);
  if (match === null || match[1] !== data.repo) return 2;
  return print({ permission: data.writers.includes(match[2] ?? '') ? 'write' : 'read' });
}

function main() {
  const log = process.env.FAKE_GH_LOG;
  if (log) appendFileSync(log, `${JSON.stringify({ args, cwd: process.cwd() })}\n`);
  /** @type {Data} */
  const data = JSON.parse(readFileSync(process.env.FAKE_GH_DATA ?? '', 'utf8'));
  const env = process.env;
  if (data.broken || env.GH_HOST || env.GH_REPO || env.GH_PROMPT_DISABLED !== '1') return 5;
  if (args[0] === 'issue') return issueCommand(data);
  return args[0] === 'api' ? apiCommand(data) : 2;
}

process.exitCode = main();
