// What the stage guard allows (ADR-0041, ADR-0043). Pure apart from resolving links and
// reading the pack's paid host list;
// `stage-guard.mjs` is the entry Claude Code starts. Node built-ins only. Anything this
// module cannot read or check is denied.
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @typedef {{ worktree: string, home: string, configDir: string, packDir: string,
 *   windows: boolean }} Place
 * @typedef {{ allow: true } | { allow: false, reason: string }} Decision
 * @typedef {(p: string, roots: Roots) => string | undefined} Problem
 * @typedef {{ worktree: string[], pack: string[], config: string[], configFile: string }} Roots
 */

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const READ_TOOLS = new Set(['Read', 'NotebookRead', 'LS', 'Grep', 'Glob']);
const PATH_FIELDS = ['file_path', 'notebook_path', 'path'];
/** A git subcommand in command position (after `git` and its global options). */
const GIT_SUBCOMMAND =
  /\bgit(?:\.exe)?((\s+-C\s+\S+)|(\s+--[\w-]+(=\S+)?))*\s+(push|fetch|config|remote|update-ref|symbolic-ref|tag|replace|credential[\w-]*)\b/i;

/** The field of a search tool that names files, not content. */
const PATTERN_FIELD = new Map([
  ['Glob', 'pattern'],
  ['Grep', 'glob'],
]);
const ENV_FILE = /(^|[^\w.])\.env(?![\w-]|\.example\b)/i;

/** @type {readonly [RegExp, string][]} */
const SHELL_RULES = [
  [/xype-factory|factory-spine|factory-pack/i, 'the factory CLI and pack are for people'],
  [/xype-ai[\\/]+dist/i, 'the factory CLI and pack are for people'],
  [
    /\b(approve-spec|request-spec-changes|mark-merged|finish-unverified|explore-unattended|allow-unattended-explore|check-preview|save-test-account|forget-test-account|set-model)\b|\b(merge|resume|cancel)\s+issue-\d/i,
    'human decisions are for people',
  ],
  [/(^|[^\w.-])\.factory([^\w.-]|$)/i, '.factory/ belongs to the spine'],
  // The person's choices and the spine's records. Only a job's own folder is open to its
  // agent, `.xype/worktrees/<project>/<id>/`, and no path that climbs back out of it.
  [
    /(^|[^\w.-])\.xype(?![\w-]|[\\/]+worktrees[\\/]+[\w.-]+[\\/]+[\w.-])/i,
    '.xype/ belongs to the person',
  ],
  [
    /\.xype[\\/]+worktrees[\\/](?:[^\s;&|]*[\\/])?\.\.([\\/\s;&|'")]|$)/i,
    '.xype/ belongs to the person',
  ],
  [/\.step\.json\b/i, 'the records of the steps belong to the spine'],
  [/(^|[^\w.-])\.git([\\/]|\s|$)|\.gitconfig|core\.(hookspath|fsmonitor)/i, 'git internals'],
  [/(^|[\s;&|(`])gh(\.exe)?(\s|$)/i, 'agents do not use gh'],
  [GIT_SUBCOMMAND, 'agents do not push or change git config, remotes or refs'],
  [/\bgit\b.*\sbranch\s+(-\S*[dfm]|--(force|delete|move))/i, 'agents do not move branches'],
  [/--(git-common-dir|git-dir|git-path|absolute-git-dir)\b/i, 'git internals'],
  [/\bgit\s+-c\b|--no-verify|\bgit\b[^;&|\n]*\bcommit\b[^;&|\n]*\s-[a-z]*n/i, 'git hooks stay on'],
  [
    /\.claude(\.json|[\\/]+(?!(rules|agents|commands|skills|specs)([\\/]|$))|\s|$)/i,
    'claude config',
  ],
  // Only a worktree-relative `.claude/rules/...` is allowed: not one under a home or
  // absolute folder, and never one that climbs back out with `..`.
  [/(?<!(^|[\s'"=])\.)[\\/]\.claude\b|\.claude[\\/][^\s;&|]*\.\./i, 'claude config'],
  [/\.credentials|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CONFIG_DIR|ANTHROPIC_\w*(KEY|TOKEN)/i, 'tokens'],
  [
    /\.git-credentials|git-credential|[._]netrc|\.config[\\/]+gh\b|GitHub CLI|(^|[\s'"=\\/])\.ssh\b/i,
    'saved sign-ins are not for agents',
  ],
  [
    /\b(cmdkey|vaultcmd)\b|\bCred(Read|Enumerate)|PasswordVault|credential\.ps1|Get-StoredCredential/i,
    'saved sign-ins are not for agents',
  ],
  [ENV_FILE, '.env files are not for agents'],
  [/(^|[;&|(`]\s*)(env|printenv|set|export|compgen\s+-e)\s*($|[;&|)`>])/i, 'the environment'],
  [/\b(gci|ls|dir|get-childitem)\s+env:|\$env:|\[environment\]|\benviron\b/i, 'the environment'],
  [/(^|[\s'"=])(\\\\|\/\/)[^\s\\/]+[\\/]/, 'network paths are not for agents'],
];

/**
 * The paid endpoints of a host list, lowercase. A missing file throws and an empty list
 * is refused, so the hook denies rather than letting every call through.
 * @param {URL | string} file @returns {string[]}
 */
export function paidHosts(file = new URL('./paid-api-hosts.txt', import.meta.url)) {
  const hosts = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim().toLowerCase())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (hosts.length === 0) throw new Error('the paid host list is empty');
  return hosts;
}

/** @param {string} reason @returns {Decision} */
const deny = (reason) => ({ allow: false, reason });
/** @type {Decision} */
const ALLOW = { allow: true };

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Resolves links of the nearest folder that exists, so a new file under a link counts. */
/** @param {string} full */
function realOf(full) {
  const tail = [];
  let at = full;
  for (;;) {
    try {
      return path.join(realpathSync.native(at), ...tail.reverse());
    } catch {
      const up = path.dirname(at);
      if (up === at) return full;
      tail.push(path.basename(at));
      at = up;
    }
  }
}

/** @param {string} p @param {boolean} windows */
function norm(p, windows) {
  const slashed = path.resolve(p).replaceAll('\\', '/');
  return windows ? slashed.toLowerCase() : slashed;
}

/** @param {string} p @param {string[]} roots */
const inside = (p, roots) =>
  roots.some((root) => p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`));

/** A folder as written and with its links resolved, both normalized. */
/** @param {string} p @param {boolean} windows */
const both = (p, windows) => [...new Set([norm(p, windows), norm(realOf(p), windows)])];

/** @param {Place} place @returns {Roots} */
function rootsOf(place) {
  return {
    worktree: both(place.worktree, place.windows),
    pack: both(place.packDir, place.windows),
    config: [
      ...both(place.configDir, place.windows),
      ...both(path.join(place.home, '.claude'), place.windows),
    ],
    configFile: norm(path.join(place.home, '.claude.json'), place.windows),
  };
}

/** @type {Problem} */
function readProblem(p, roots) {
  if (!inside(p, roots.worktree)) return 'agents stay in their worktree';
  const name = p.slice(p.lastIndexOf('/') + 1);
  if ((name === '.env' || name.startsWith('.env.')) && name !== '.env.example') return '.env files';
  if (inside(p, roots.config) || p === roots.configFile) return 'the claude config folder';
  if (inside(p, roots.pack)) return 'the pack is not for agents';
  return undefined;
}

/** @type {Problem} */
function writeProblem(p, roots) {
  const segments = p.split('/');
  if (segments.includes('.factory')) return '.factory/ belongs to the spine';
  if (segments.includes('.git')) return 'git internals are not for agents';
  if (/\/\.claude\/(settings[^/]*\.json$|hooks(\/|$))/.test(p)) return 'claude settings and hooks';
  if (p.endsWith('/.mcp.json')) return 'MCP config is not for agents';
  return readProblem(p, roots);
}

/** @param {string} given @param {Place} place @param {Problem} problem */
function pathProblem(given, place, problem) {
  // A network or device path would reach other machines (and send credentials) before
  // any check could resolve it, so it is refused before touching the file system.
  if (/^[\\/]{2}/.test(given)) return 'network and device paths are not for agents';
  // Windows drops a trailing dot or space from a name, so `.git.` could mean `.git`.
  if (given.split(/[\\/]/).some((s) => /[. ]$/.test(s) && s !== '.' && s !== '..')) {
    return 'names ending in a dot or space are not for agents';
  }
  const full = path.resolve(place.worktree, given);
  if (/^[\\/]{2}/.test(full)) return 'network and device paths are not for agents';
  const roots = rootsOf(place);
  // The path as written first: one already refused never reaches the file system.
  return (
    problem(norm(full, place.windows), roots) ?? problem(norm(realOf(full), place.windows), roots)
  );
}

/** @param {unknown} pattern */
function patternProblem(pattern) {
  if (typeof pattern !== 'string') return undefined;
  // Braces and commas separate alternatives (`{..,src}`), so they count as boundaries.
  if (/(^|[{,]\s*)(~|[\\/]|[a-z]:)|(^|[\\/{},])\.\.([\\/{},]|$)/i.test(pattern)) {
    return 'searches stay in the worktree';
  }
  if (ENV_FILE.test(pattern) || /\.claude\b/i.test(pattern)) return 'searches skip secrets';
  return undefined;
}

/**
 * @param {string} tool @param {Record<string, unknown>} input @param {Place} place
 * @param {Problem} problem @param {boolean} needsPath @returns {Decision}
 */
function checkPaths(tool, input, place, problem, needsPath) {
  const given = PATH_FIELDS.map((f) => input[f]).filter((v) => v !== undefined);
  if (given.some((v) => typeof v !== 'string' || v === '')) return deny('a path is not readable');
  if (given.length === 0 && needsPath) return deny('no path to check');
  for (const value of /** @type {string[]} */ (given)) {
    const why = pathProblem(value, place, problem);
    if (why !== undefined) return deny(why);
  }
  const field = PATTERN_FIELD.get(tool);
  const why = field === undefined ? undefined : patternProblem(input[field]);
  return why === undefined ? ALLOW : deny(why);
}

/** @param {unknown} command @param {Place} place @returns {Decision} */
function checkShell(command, place) {
  if (typeof command !== 'string') return deny('no command to check');
  // The spellings of one path in Git Bash and PowerShell: escaped or quoted spaces, `/c/`.
  const text = command
    .replace(/\\(?= )|['"]/g, '')
    .replaceAll('\\', '/')
    .toLowerCase()
    .replace(/(^|[\s=:;&|(`])\/([a-z])(?=\/)/g, '$1$2:');
  if (text.includes(place.packDir.replaceAll('\\', '/').toLowerCase())) return deny('the pack');
  const hit = SHELL_RULES.find(([rule]) => rule.test(command));
  return hit === undefined ? ALLOW : deny(hit[1]);
}

/**
 * Decides one PreToolUse call. Tools it does not know are checked by their fields: a
 * `command` as a shell command, any path as a write.
 * @param {unknown} payload @param {Place} place @returns {Decision}
 */
export function decide(payload, place) {
  if (!isRecord(payload) || typeof payload.tool_name !== 'string') return deny('unknown call');
  const input = payload.tool_input;
  if (!isRecord(input)) return deny('unknown tool input');
  const tool = payload.tool_name;
  // Any field of any tool (a command, a URL, a search) naming a paid endpoint: stage runs
  // keep the paid-API guard the project's own hooks give interactive sessions.
  const text = JSON.stringify(input).toLowerCase();
  if (paidHosts().some((host) => text.includes(host)))
    return deny('paid model APIs are not for agents');
  if (SHELL_TOOLS.has(tool) || typeof input.command === 'string') {
    const shell = checkShell(input.command, place);
    if (!shell.allow || SHELL_TOOLS.has(tool)) return shell;
  }
  if (READ_TOOLS.has(tool)) return checkPaths(tool, input, place, readProblem, tool === 'Read');
  return checkPaths(tool, input, place, writeProblem, WRITE_TOOLS.has(tool));
}

/**
 * Where the guard runs, from the hook's arguments (`--worktree <absolute folder>`).
 * @param {readonly string[]} argv @returns {Place}
 */
export function placeFrom(argv) {
  const [flag, worktree, ...rest] = argv;
  if (
    flag !== '--worktree' ||
    worktree === undefined ||
    !path.isAbsolute(worktree) ||
    rest.length > 0
  ) {
    throw new Error('the guard needs --worktree <absolute folder>');
  }
  const home = homedir();
  return {
    worktree,
    home,
    configDir: process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    packDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
    windows: process.platform === 'win32',
  };
}

/** Runs the guard on raw stdin; returns the exit code and what to print on stderr. */
/** @param {string} raw @param {Place} place */
export function hook(raw, place) {
  try {
    const decision = decide(JSON.parse(raw), place);
    if (decision.allow) return { code: 0, stderr: '' };
    return { code: 2, stderr: `blocked by the XYPE stage guard: ${decision.reason}\n` };
  } catch {
    return { code: 2, stderr: 'blocked by the XYPE stage guard: the call could not be read\n' };
  }
}
