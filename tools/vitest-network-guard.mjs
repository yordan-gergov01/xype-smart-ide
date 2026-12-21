// Network guard for vitest: a test process connects only to this machine (rule 06,
// ADR-0012, ADR-0041). Each package lists this file in `test.setupFiles`; a repo check
// enforces it.
//
// It refuses, before any packet leaves:
// - TCP and TLS connects (`net.Socket.prototype.connect`, the path of `net`, `tls`,
//   `http`, `https` and undici's `fetch`) to a host that is not local;
// - UDP sends and connects (`dgram`) to a host that is not local;
// - name lookups and DNS queries (`dns.lookup`, `dns.resolve*`, `dns.Resolver` and their
//   promise forms) of a host that is not local;
// - `fetch` of a URL whose host is not local, before undici starts.
// Local means loopback (127.0.0.0/8, ::1, IPv4-mapped loopback), `localhost`,
// `*.localhost` and Unix sockets or named pipes. Every refusal is recorded; a test that
// swallows the error still fails in `afterEach`. A test that expects a refusal takes it
// through the global guard's `takeRefusals()`.
//
// It also refuses to start the real Claude Code: an executable named `claude` (any
// launcher extension), its npm package's entry script, `npx` or `npm exec` of it, or a
// shell whose command line runs any of these; through spawn, exec, execFile, fork and
// the sync forms. The fake `claude` runs as `node fake-claude.mjs` and passes. The real
// GitHub CLI (`gh`, signed in as the person) is refused the same way; the fake runs as
// `node fake-gh.mjs`.
//
// Patched exports are synced to named ESM imports (`import { spawn } from ...`).
//
// As a backstop that matches no names, `CLAUDE_CONFIG_DIR` points at an empty folder, so
// a `claude` that starts anyway inherits no settings or file-based sign-in, and the test
// process drops API-key, provider and sign-in token variables by name (best effort: a
// sign-in kept in the operating system's credential store may still be found).
// Worker threads are refused: they would get built-ins without these patches.
//
// Limits: this is a tripwire against accidents, not a sandbox. What a child process does
// on the network is not covered (the fake `claude` makes no calls); any server or proxy
// already running on this machine is reachable on loopback; a `*.localhost` name may
// still reach the system's resolver; a copy of `claude` renamed to something else is
// not recognised; `node --test` suites (the hooks tests) do not load this file.
import childProcess from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import workerThreads from 'node:worker_threads';

import { afterEach } from 'vitest';

const GUARD = Symbol.for('xype.networkGuard');

export class NetworkRefusedError extends Error {
  /** @override */
  name = 'NetworkRefusedError';
}

/** @type {string[]} */
const refusals = [];

/**
 * @param {unknown} host
 * @returns {boolean}
 */
export function isLocalHost(host) {
  if (typeof host !== 'string') return false;
  const name = host
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  if (name === '::1' || name === '0:0:0:0:0:0:0:1') return true;
  if (name.startsWith('::ffff:')) {
    const rest = name.slice(7);
    return net.isIPv4(rest) ? isLocalHost(rest) : /^7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(rest);
  }
  return net.isIPv4(name) && name.startsWith('127.');
}

/** @param {string} message */
function refuse(message) {
  refusals.push(message);
  return new NetworkRefusedError(message);
}

/** @param {unknown} host @param {string} via */
function refuseUnlessLocal(host, via) {
  if (isLocalHost(host)) return;
  throw refuse(`network guard: ${via} to ${String(host)} refused (tests reach only this machine)`);
}

/** The refusals recorded since the last call; clears them. */
export function takeNetworkRefusals() {
  return refusals.splice(0);
}

/**
 * The host a `Socket#connect` call targets, or undefined for a Unix socket or pipe.
 * `net.connect` passes its normalized arguments as one array.
 * @param {unknown[]} args
 */
function connectHost(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first === 'string' && !/^[0-9]+$/.test(first)) return undefined;
  if (typeof first === 'object' && first !== null) {
    const options = /** @type {{ path?: unknown, host?: unknown }} */ (first);
    if (typeof options.path === 'string') return undefined;
    return typeof options.host === 'string' ? options.host : 'localhost';
  }
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

/**
 * A caller-supplied `lookup` could answer `localhost` with a remote address; check what
 * it returns.
 * @param {unknown[]} args
 */
function guardCustomLookup(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first !== 'object' || first === null) return;
  const options = /** @type {{ lookup?: unknown }} */ (first);
  if (typeof options.lookup !== 'function') return;
  const lookup = /** @type {Function} */ (options.lookup);
  /** @param {unknown} host @param {unknown} opts @param {Function} done */
  options.lookup = (host, opts, done) =>
    lookup(
      host,
      opts,
      (
        /** @type {unknown} */ error,
        /** @type {unknown} */ address,
        /** @type {unknown[]} */ ...rest
      ) => {
        const all = Array.isArray(address)
          ? address.map((a) => /** @type {{ address?: unknown }} */ (a).address)
          : [address];
        const away = all.find((a) => !isLocalHost(a));
        if (error === null && away !== undefined) {
          done(refuse(`network guard: lookup of ${String(host)} gave ${String(away)}, refused`));
          return;
        }
        done(error, address, ...rest);
      },
    );
}

function guardSockets() {
  const connect = net.Socket.prototype.connect;
  /** @this {net.Socket} @param {unknown[]} args */
  function guardedConnect(...args) {
    const host = connectHost(args);
    if (host !== undefined) refuseUnlessLocal(host, 'connect');
    guardCustomLookup(args);
    return Reflect.apply(connect, this, args);
  }
  net.Socket.prototype.connect = /** @type {typeof connect} */ (guardedConnect);

  for (const method of /** @type {const} */ (['send', 'connect'])) {
    const original = dgram.Socket.prototype[method];
    /** @this {dgram.Socket} @param {unknown[]} args */
    function guardedUdp(...args) {
      const host = args.find((a, i) => i > 0 && typeof a === 'string');
      refuseUnlessLocal(host ?? 'localhost', `udp ${method}`);
      return Reflect.apply(original, this, args);
    }
    dgram.Socket.prototype[method] = /** @type {never} */ (guardedUdp);
  }
}

/** Wraps every `lookup` and `resolve*` function of `target` (a module or a prototype). */
function guardNameFunctions(/** @type {Record<string, unknown>} */ target) {
  for (const name of Object.keys(target)) {
    const original = target[name];
    if (typeof original !== 'function' || !/^(lookup|resolve|reverse)/.test(name)) continue;
    const fn = /** @type {Function} */ (original);
    const custom = /** @type {Record<symbol, unknown>} */ (/** @type {unknown} */ (fn))[
      promisify.custom
    ];
    /** @this {unknown} @param {unknown[]} args */
    function guardedName(...args) {
      refuseUnlessLocal(args[0], `dns ${name}`);
      return Reflect.apply(fn, this, args);
    }
    if (typeof custom === 'function') {
      const promised = /** @type {Function} */ (custom);
      /** @type {Record<symbol, unknown>} */ (/** @type {unknown} */ (guardedName))[
        promisify.custom
      ] = (/** @type {unknown[]} */ ...args) => {
        refuseUnlessLocal(args[0], `dns ${name}`);
        return Reflect.apply(promised, target, args);
      };
    }
    target[name] = guardedName;
  }
}

function guardNames() {
  const resolverMethods = (/** @type {Function} */ ctor) =>
    Object.getOwnPropertyNames(ctor.prototype).filter((n) => /^(resolve|reverse)/.test(n));
  for (const ctor of [dns.Resolver, dns.promises.Resolver]) {
    const proto = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctor.prototype));
    const picked = Object.fromEntries(resolverMethods(ctor).map((n) => [n, proto[n]]));
    guardNameFunctions(picked);
    Object.assign(proto, picked);
  }
  guardNameFunctions(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (dns)));
  guardNameFunctions(
    /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (dns.promises)),
  );
}

function guardFetch() {
  const original = globalThis.fetch;
  /** @param {Parameters<typeof fetch>} args */
  function guardedFetch(...args) {
    const [input] = args;
    try {
      const url = new URL(input instanceof Request ? input.url : String(input));
      refuseUnlessLocal(url.hostname, 'fetch');
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return original(...args);
  }
  globalThis.fetch = guardedFetch;
}

const CLAUDE = /^claude(\.exe|\.cmd|\.bat|\.ps1)?$/;
const SHELLS = /^(sh|bash|zsh|dash|fish|env|cmd|powershell|pwsh)(\.exe)?$/;
const RUNNERS = /^(npx|npm|pnpm|pnpx|yarn|bunx?)(\.cmd|\.exe)?$/;
const CLAUDE_WORD = /(^|[\s/\\"'`&|;(=<>])claude(\.exe|\.cmd|\.bat|\.ps1)?($|[\s"'`&|;)<>])/i;
const CLAUDE_PACKAGE = /@anthropic-ai[\\/]+claude-code|claude-code[\\/]+cli\.m?js/i;

/**
 * Whether starting `file` with `args` (or, with `shell`, running that command line)
 * would start the real Claude Code.
 * @param {unknown} file @param {readonly unknown[]} args @param {boolean} [shell]
 */
export function startsClaude(file, args, shell = false) {
  const words = [String(file), ...args.map(String)];
  const name = basename(String(file)).toLowerCase();
  const named = words.some((w) => CLAUDE.test(basename(w).toLowerCase()));
  if (CLAUDE.test(name) || named || words.some((w) => CLAUDE_PACKAGE.test(w))) return true;
  if (shell || SHELLS.test(name) || RUNNERS.test(name)) {
    return words.some((w) => CLAUDE_WORD.test(w));
  }
  return false;
}

const GH = /^gh(\.exe|\.cmd|\.bat|\.ps1)?$/;
const GH_WORD = /(^|[\s/\\"'`&|;(=<>])gh(\.exe|\.cmd|\.bat|\.ps1)?($|[\s"'`&|;)<>])/i;

/**
 * Whether starting `file` with `args` (or, with `shell`, that command line) would start
 * the real GitHub CLI, which reaches GitHub with the person's sign-in.
 * @param {unknown} file @param {readonly unknown[]} args @param {boolean} [shell]
 */
export function startsGh(file, args, shell = false) {
  const words = [String(file), ...args.map(String)];
  const name = basename(String(file)).toLowerCase();
  if (GH.test(name) || words.some((w) => GH.test(basename(w).toLowerCase()))) return true;
  if (shell || SHELLS.test(name) || RUNNERS.test(name)) return words.some((w) => GH_WORD.test(w));
  return false;
}

/** @param {unknown} file @param {readonly unknown[]} args @param {boolean} [shell] */
function refuseClaude(file, args, shell) {
  if (startsClaude(file, args, shell)) {
    throw refuse('network guard: a test tried to start the real claude (use the fake runner)');
  }
  if (startsGh(file, args, shell)) {
    throw refuse('network guard: a test tried to start the real gh (use fake-gh.mjs)');
  }
}

/** Splits the arguments of `spawnSync(file, [args], [options])` and its relatives. */
function syncCall(/** @type {unknown[]} */ args) {
  const [file, second, third] = args;
  const list = Array.isArray(second) ? second : [];
  const options = /** @type {{ shell?: unknown } | undefined} */ (
    Array.isArray(second) ? third : second
  );
  return { file, list, shell: Boolean(options?.shell) };
}

function guardChildProcesses() {
  // `ChildProcess#spawn` is where spawn, exec, execFile and fork all end up; it is not in
  // the public types. By then a shell call is already `sh -c <command>`.
  const proto =
    /** @type {{ spawn: (options: { file?: unknown, args?: unknown[] }) => unknown }} */ (
      /** @type {unknown} */ (childProcess.ChildProcess.prototype)
    );
  const spawn = proto.spawn;
  /** @this {unknown} @param {{ file?: unknown, args?: unknown[] }} options */
  function guardedSpawn(options) {
    refuseClaude(options.file, options.args ?? []);
    return Reflect.apply(spawn, this, [options]);
  }
  proto.spawn = guardedSpawn;

  for (const name of /** @type {const} */ (['spawnSync', 'execFileSync', 'execSync'])) {
    const original = childProcess[name];
    /** @param {unknown[]} args */
    function guardedSync(...args) {
      const call = syncCall(args);
      refuseClaude(call.file, call.list, name === 'execSync' || call.shell);
      return Reflect.apply(original, childProcess, args);
    }
    childProcess[name] = /** @type {never} */ (guardedSync);
  }
}

function guardWorkers() {
  function RefusedWorker() {
    throw refuse('network guard: worker threads would run without the guard; refused');
  }
  workerThreads.Worker = /** @type {never} */ (RefusedWorker);
}

// Install once per process, even if a runner loads the setup file again.
if (!(GUARD in globalThis)) {
  const emptyConfig = mkdtempSync(join(tmpdir(), 'xype-no-claude-'));
  process.env.CLAUDE_CONFIG_DIR = emptyConfig;
  process.on('exit', () => {
    rmSync(emptyConfig, { recursive: true, force: true });
  });
  // Names only, values never read: a claude that starts anyway gets no key or token.
  for (const name of Object.keys(process.env)) {
    if (
      /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN$|AWS_BEARER_TOKEN_BEDROCK$)/i.test(
        name,
      )
    ) {
      delete process.env[name];
    }
  }
  guardWorkers();
  guardSockets();
  guardNames();
  guardFetch();
  guardChildProcesses();
  syncBuiltinESMExports();
  for (const name of Object.keys(process.env)) {
    if (name.toLowerCase().endsWith('_proxy')) delete process.env[name];
  }
  // Tests reach the guard through a global, so no package imports across folders.
  Object.defineProperty(globalThis, GUARD, {
    value: Object.freeze({
      takeRefusals: takeNetworkRefusals,
      isLocalHost,
      startsClaude,
      startsGh,
    }),
  });
}

afterEach(() => {
  const guard = /** @type {{ takeRefusals: () => string[] }} */ (
    /** @type {Record<symbol, unknown>} */ (globalThis)[GUARD]
  );
  const missed = guard.takeRefusals();
  if (missed.length > 0) {
    throw new NetworkRefusedError(`the test reached for the network:\n${missed.join('\n')}`);
  }
});
