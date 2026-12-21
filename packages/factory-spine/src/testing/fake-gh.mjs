// A stand-in for `gh`, run as `node fake-gh.mjs <args>`. It answers `issue list`,
// `issue view` and `api repos/<repo>/collaborators/<login>/permission` from the JSON file
// named by FAKE_GH_DATA ({ repo, issues: [gh issue objects], writers: [logins], broken }).
// Every call must name the host github.com. It refuses GH_HOST and GH_REPO (the adapter strips them) and a missing
// GH_PROMPT_DISABLED, appends each call's arguments and working folder to FAKE_GH_LOG when
// set, and never touches the network.
import { appendFileSync, readFileSync } from 'node:fs';

/**
 * @typedef {{ number: number, state: string, labels: { name: string }[] }} GhIssue
 * @typedef {{ repo: string, issues: GhIssue[], writers: string[], broken: boolean }} Data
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
    const labelled = open.filter((i) => i.labels.some((l) => l.name === label));
    return print(labelled.map((i) => ({ number: i.number })));
  }
  const issue = data.issues.find((i) => String(i.number) === args[2]);
  if (args[1] !== 'view' || issue === undefined) return 1;
  return print({ ...issue, comments: [] });
}

/** @param {Data} data */
function apiCommand(data) {
  if (option('--hostname') !== 'github.com') return 4;
  const path = args.at(-1) ?? '';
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
