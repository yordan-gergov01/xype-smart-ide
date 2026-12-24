# Gate and risk rules (slice 3.6)

ADR-0044 (risk and evidence, amendment "the gate and the rule band"), brief §3.4, §3.12; ADR-0043 (overlay). Scope: the gate seam with a real adapter, a fake and a contract; risk rules as a pure function; the rule band in the job. Not here: git, worktrees, the diff and the orchestrator that wires them (Phase 4).

## Gate

```ts
interface GateRun {
  readonly checksFile: string;  // absolute; outside cwd; the base commit's copy, never the worktree's
  readonly cwd: string;         // absolute; the job's worktree (must exist)
  readonly baseSha: string;     // 40 hex; the checks get it as XYPE_BASE_SHA
  readonly timeoutMs: number;   // 1 s – 2 h
}
interface GateResult {           // `log` stays on this machine (job folder), never the hub
  readonly passed: boolean;      // only exit 0 within the timeout
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly durationMs: number;
  readonly log: string;          // the last 64 Ki characters of stdout and stderr
}
interface GateRunner { run(gate: GateRun, signal: AbortSignal): Promise<GateResult> }
```

- `ShellGate({ shell: { file, args }, env })`: `file` absolute (Git Bash's `sh.exe` on Windows), named only by a composition root; spawns `file ...args checksFile` with no shell option, `cwd` = the worktree.
- The child gets an **allowlist** of variables only (`GATE_VARIABLES`: path, home, temp and system folders, `PATHEXT`, `COMSPEC`, `APPDATA`, `LOCALAPPDATA`, locale, CA bundle paths) and, when they name absolute folders, where a language's tools live (`JAVA_HOME`, `GOPATH`, `GOROOT`, `CARGO_HOME`, `RUSTUP_HOME`, `DOTNET_ROOT`, `ANDROID_HOME`, `GEM_HOME`), plus `CI=true` and `XYPE_BASE_SHA`. Sign-in, GitHub, provider and proxy variables never reach it; files the user can read stay reachable (ADR-0044 amendment).
- Refused before start (`GateRefusedError`): a relative or network path, a missing worktree, a missing `checksFile` or one inside `cwd` once links are resolved, a base that is not a full commit id, a timeout outside the range.
- A timeout or an abort ends the whole process tree (shared with the claude runner) and fails the gate; an abort throws `GateAbortedError`. A start failure fails the gate with `exitCode: null`. After every run everything the checks started is ended (process group, or a job object on Windows).
- `FakeGate` returns a scripted result; both pass `testing/gate-contract.ts` (scripts in temporary folders, never this repository's `checks.sh`).

## Risk rules

- Pack defaults (`defaultRiskRules()`): `high` for auth and secrets, data and migrations, infra and CI/CD, code that editors and git run (`.vscode/`, `.husky/`, `.npmrc`, ...), AI prompts and agent config (`.claude/`, `CLAUDE.md`, prompts) and the overlay itself (`.factory/`), at any depth; `medium` for dependency manifests and lockfiles. A project's overlay should make its own gate tooling high.
- Overlay `.factory/risk.json`: `{ "rules": [{ "name", "band", "paths": [glob…] }] }`, validated strictly (`parseRiskRules`, `RiskRulesInvalidError`, ≤ 64 KiB, ≤ 200 rules, ≤ 100 globs each, names `^[a-z0-9-]{1,40}$`). It adds rules; it can never remove or lower a pack rule. `init` writes an empty one.
- `ruleBand(paths, rules) → { band, reasons }`: the highest band of any rule matching any path (`low` when none); `reasons` are the names of the rules that set it, sorted, never paths. Globs (`**` as a segment, `*`, `?`) are matched segment by segment on `/`-separated paths in lowercase (`glob.ts`, no regular expressions, time proportional to the lengths, so no glob or path can stall the spine); unlike shell globs, `*` and `**` match names that start with a dot. Security words (auth, token, secret, session, ...) match in any file or folder name at any depth.
- The rule files are read from the base commit like `checks.sh` (Phase 4), never from the worktree.

## Rule band in the job (schema version 2)

- `job.json` gains `ruleBand` (`null` until the first gate pass). Version 1 files are refused (no real jobs exist yet).
- `gate.passed` carries `band`, the rule band of the current diff; `ruleBand` becomes the higher of the old and the new one, so a later build cannot lower it.
- `risk.assessed` is refused below `ruleBand` (and below an earlier `riskBand`); a job file with `riskBand` below `ruleBand` is refused. Review lenses (4.x) use `ruleBand`.
- Phase 4 feeds `ruleBand` a diff with both sides of renames, deletions and untracked files, unquoted.

## Tests

- Gate contract: pass, fail with exit code, timeout (tree ended), abort, a missing shell, the log tail cap, the environment allowlist (a canary variable and a token name never reach the script).
- Refusals: relative paths, `checksFile` inside `cwd`, a linked `checksFile`, bad timeouts.
- Risk: each pack category (dot folders, security words in folder names, key files), overlay additions, glob forms and a timing bound on adversarial globs and paths, an overlay cannot lower, case-insensitivity, reasons sorted and path-free, strict validation.
- Transitions: `gate.passed` raises `ruleBand` and never lowers it; `risk.assessed` below `ruleBand` refused (ADR-0044 Confirmation).
