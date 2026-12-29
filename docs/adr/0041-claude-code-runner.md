# 0041 — Runner: the user's headless Claude Code, accounts, limits and a fake runner

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §1.1, §4, §5.4

## Context and problem statement

The spine needs to run one agent per stage (ADR-0042). The agent is Claude Code. It must run on the developer's own account, within limits the factory sets, and never during tests or CI.

Verified in the Claude Code docs on 2026-12-16:
- `claude -p` runs headless with `--output-format json` or `stream-json` (stream-json needs `--verbose`), `--max-turns`, `--max-budget-usd`, `--permission-mode`, `--allowedTools`/`--disallowedTools`, `--append-system-prompt-file`, `--agents`, `--model`, `--session-id`/`--resume`, `--json-schema` and `--bare`.
- The result has `session_id`, `total_cost_usd` (an estimate from a built-in price table), `num_turns`, `is_error` and `subtype` (`error_max_turns`, `error_max_budget_usd`, …).
- Hooks run in `-p` mode unless `--bare` is passed.
- `-w` names its branches `worktree-<name>`.
- Third-party products may not offer Claude.ai login or route requests through users' Pro or Max plans, nor store or forward their credentials. A user may sign in to the unmodified binary with their own plan. The docs do not say whether an app that spawns the user's CLI counts as routing.

## Decision drivers

- The user's own account, never XYPE's.
- Hard limits per stage that do not depend on the agent behaving.
- Tests and CI that never call a model.

## Considered options

1. **Spawn the user's unmodified `claude -p`, one process per stage, behind a runner seam with a fake.**
2. The Agent SDK with an API key.
3. One long interactive Claude Code session that runs the whole pipeline.

## Decision outcome

Chosen option: **1**, because it keeps the user's own login and terms, and gives each stage its own limits, tools and model.

- **Runner seam.** `ClaudeRunner` starts one stage with a short prompt written by the spine (untrusted text stays in files it points to), an optional appended system-prompt file, model, permission mode, tool allow- and deny-lists, turn and budget caps, and a working directory, and returns metadata only: session id, Claude Code version, subtype, turns, duration and estimated cost. The real adapter spawns an absolute-path `claude -p --output-format stream-json --verbose` without a shell; it never passes `--bare`, so hooks run, and refuses any argument that starts with `-`.
- **Fake runner.** Replays recorded stream-json sessions. Both adapters pass one contract suite. Tests and CI only use the fake. The Node network guard (`tools/vitest-network-guard.mjs`, in every package's vitest setup) refuses every non-local host like the Python one (ADR-0012), and is a tripwire against accidentally starting `claude`: it refuses executables named `claude`, its npm entry script, `npx` of it and shells running it, and, as a best-effort backstop, points `CLAUDE_CONFIG_DIR` at an empty folder and drops API-key and token variables from the test process (a sign-in in the operating system's credential store may still be found). It is not a sandbox. The real adapter has no default executable; only a composition root names it.
- **Billing.** The child's environment loses every `ANTHROPIC_*`, `CLAUDE_CODE_USE_*` and `AWS_BEARER_TOKEN_BEDROCK` variable. The run must report `apiKeySource: "none"` in its `system`/`init` message before anything else counts; any other or missing value stops it as soon as that message arrives (at most one request may already be out). A user's own sign-in token (`CLAUDE_CODE_OAUTH_TOKEN`), like every other variable, is passed through to the child unread; XYPE never reads, stores or logs it. Claude Code also applies an `env` block from its settings files; the stage guard below keeps the worktree's settings out and blanks provider and endpoint variables over the user's. The stage guard (amendment below) mitigates this settings gap, pending the owner's check with the real `claude`.
- **Worktrees.** The spine creates `factory/<id>` branches and worktrees itself and removes them when a job ends.
- **Accounts.** XYPE never touches, reads or stores Claude OAuth tokens, never modifies the binary, and never resells or pays for usage. API-key mode (option 2) stays off until the owner approves it. Personal use and dogfooding first; written clearance from Anthropic before a public release.
- **Cost.** `total_cost_usd` is shown as "estimated cost"; limits are `--max-turns` and `--max-budget-usd`, set per stage in `.factory/config`.

### Consequences

- Good: per-stage limits, tools and models; a crash of one stage does not lose the job (the spine owns the state).
- Good: the whole pipeline is testable without a model.
- Bad: XYPE depends on CLI flags and the stream-json format; the adapter records the CLI version per job and the contract suite catches format drift.
- Bad: the account question is open until Anthropic answers (plan R1).

### Confirmation

The runner contract suite passes for the fake and, run by hand by the owner, for the real adapter; CI has no path to Anthropic's hosts, and a tripwire against starting the real `claude` (`server/tests/architecture/test_network_guard.py`, `packages/factory-spine/src/network-guard.test.ts`, `tools/paid_api_hosts.txt`).

## Pros and cons of the options

### Headless CLI per stage

- Good: own account, hooks apply, clean limits per stage.
- Bad: process start-up cost per stage.

### Agent SDK with an API key

- Good: a typed API.
- Bad: paid usage on a key instead of the user's plan; needs the owner's approval.

### One interactive session

- Good: simplest to start.
- Bad: the stage order lives in a prompt, not in code; no per-stage limits.

## Amendment: the stage guard (slice 3.5a, accepted by the owner, 2026-12-17)

Since slice 4.10 the hook allows a list of tools and refuses every shell, so what is said below about shell commands is history, the box server is the one MCP server a run may have, and `--restricted` took the place of `--setting-sources user`, so the person's own settings and hooks do not apply either ([ADR-0058](0058-closed-box.md)).

Deviates from brief §4.4 and §5.3 as written; the brief is updated in the same change.

- **What every stage run carries.** The real adapter builds the pack's guard (ADR-0043) for each run itself, so no caller can leave it out:
  - `--setting-sources user`: the worktree's `.claude/settings.json`, `.mcp.json` and their `env`, hooks and permissions are not loaded;
  - `--settings` with the pack's inline settings: a PreToolUse hook started by absolute Node and hook paths with `--worktree <folder>`, `disableAllHooks: false`, bypass mode disabled, and provider and endpoint variables set to `""` over any user-level `env`;
  - `--strict-mcp-config` with no MCP servers;
  - the pack's fixed deny rules after the stage's own `--disallowedTools`.
- **The hook.** Fails closed: its entry denies unless the policy allows, and the pack starts it once with a known-deny and a known-allow call before use (a hook that cannot run is a non-blocking error in Claude Code). File tools stay inside the worktree; network and device paths are refused before any file access; inside the worktree writes to `.factory/`, `.git/`, Claude Code settings and hooks and `.mcp.json` are refused, as are `.env` files and the Claude Code config folder. Shell commands are refused when they name the factory CLI, human commands, `gh`, `git push`, `git config`, `git remote`, hook bypasses, git internals, Claude Code config, `.env` files, token names, the environment listing or network paths.
- **Pushing.** Agents never push; the spine pushes `factory/*` itself. Before it does, the spine's git calls must run with hooks and `fsmonitor` off and push to a URL and refspec it holds (plan follow-up).
- **Limits.** Shell commands are not confined to the worktree: they run with the user's rights, and pattern matching is best effort. Plain commands (for example through `git rev-parse` or a glob) can still write the shared git folder's hooks and config, move refs that worktrees share (`master`, other jobs' `factory/*`), write shell profiles, or rewrite `job.json` with valid content. Before the first real job the spine must snapshot the shared git folder's hooks and config, the SHAs of `master` and every `factory/*` branch, and the job file, and fail the job when a stage changed any of them (plan follow-up); a sandbox that confines shell writes to the worktree comes later. Until then the human gates are only as strong as that. The project's own hooks (for this repository, the paid-host and destructive-command guards) do not run in stage runs.
- **Unverified.** Five behaviours are not documented and the fake runner cannot show them: that `--settings` loads alongside `--setting-sources user`; that its hooks run in `-p` mode; that a hook's `args` are honoured (otherwise bare `node` starts, fails and the call goes through); that denials hold under `acceptEdits` and `dontAsk`; that `""` in `env` acts as unset. The owner checks them by hand before the first real job ([runbook](../runbooks/stage-guard-check.md)).

## Amendment: finding `claude` and the user's sign-in (slice 4.0, Proposed until the owner approves)

- **Finding `claude`.** The spine finds the user's native `claude` itself: `XYPE_CLAUDE_PATH` (absolute), then the native installer's place (`~/.local/bin/claude`, `claude.exe` on Windows), then absolute `PATH` entries. Relative entries are skipped, so a worktree never supplies `claude`; `.cmd`/`.bat` launchers are never picked. No path needs to be configured.
- **Sign-in.** `xype-factory login` starts `claude auth login` in the person's terminal; the sign-in happens in Anthropic's own flow and XYPE captures nothing. `xype-factory auth` and every `run` read `claude auth status`, run with the runner's environment (billing variables removed), and keep only its exit code and `authMethod`; the rest of the output is never stored or printed, and credentials are never read. Since 2026-12-27 the panel also shows the account's address on the person's own screen (ADR-0050); the command line does not.
- **Subscription only.** `run` refuses unless `authMethod` is `claude.ai`; `api_key`, `api_key_helper`, `oauth_token`, `third_party` and `none` are refused, so API-key mode stays off.
- **Real runs** start with slice 4.0b, which adds the integrity check and the git protections the Limits above require; the owner runs the stage guard check and then [the first real run](../runbooks/first-real-run.md).
- **Asking first.** `run` needs an interactive terminal, shows each agent stage's model and caps from the job's base copy of `config.json`, and runs nothing without a `y`.
- **Ctrl+C.** The first Ctrl+C aborts the running stage (the runner ends its process tree); the job stays at its stage and `run` continues it. Since 2026-12-27 a further Ctrl+C in the next minute only says to wait: ending the spine while it cleans up left the job marked as running. After a minute it ends the process.
- **The IDE.** The Factory panel (slice 4.6) shows the same status and calls the same commands for its sign-in and sign-out buttons.
- **Unverified.** That `claude auth status` prints JSON with `authMethod` and exits 0 when signed in and 1 when not comes from the docs only; the owner checks it in the stage guard check (check 8). A different answer fails closed (`unknown` is refused).
- **Terms.** Anthropic's terms allow a user to sign in to the unmodified `claude` with their own plan; they do not address an app that spawns it (risk R1). Personal use until written clearance.

## Amendment: protections before real runs (slice 4.0b)

- **Integrity check.** Around every agent run and gate, and between the steps of a run, the spine snapshots the shared git folder's hooks, config, HEAD, `info/` exclude and attribute files and alternates; the job worktree's `.git` link and admin files; every ref but the job's own branch and the refs others move during a run (remote-tracking, prefetch, stash); every file of every job folder; the pack's hooks; and the user's Claude Code settings and git config (hashed, never credentials). Any change beyond the files the spine wrote fails the stage, names what changed, and leaves `integrity-hold.txt`: `run` refuses until a person has looked ([runbook](../runbooks/first-real-run.md)). Right after each agent and gate, before any spine git call, the shared config and the worktree link must be unchanged. The job's own branch is checked by the tree checks (ADR-0042), against the project's ref, not through the worktree's link.
- **The spine's git.** Every spine git call runs with `core.hooksPath` pointing at the null device, `core.fsmonitor=false` and on Windows `core.longpaths=true`, by absolute path, with `GIT_*` variables removed and no system or user-level git config (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL` empty); diffs use `--no-textconv --no-ext-diff`. A hook or filter a stage planted never runs with the spine's rights. Since slice 4.3 the check also covers every `config.worktree`, the spine's git gets no code-host or Claude variables, never runs in a repository nested in the worktree, and rebuilds the index before it commits.
- **Paid endpoints.** The stage guard refuses any tool call whose input names a host from the pack's copy of `tools/paid_api_hosts.txt` (kept equal by a test; an empty or missing list denies every call). It is a tripwire like the interactive one, not a control: split strings, encodings, IP addresses or unlisted providers pass it. What stops spending is that runs carry no API key and refuse any sign-in but `claude.ai`.
- **SIGTERM** stops the running stage like Ctrl+C.
- **How far a real run goes.** Up to spec approval until slice 4.3, which brought the builder and the gate loop; then up to review; since slice 4.5 up to an open pull request.
- **Still open.** Shell commands are not confined: the check notices changes after a step rather than preventing them, and a change it does not cover (shell profiles, other folders the user can write, the spine's own sources in the main checkout) is not seen. Since slice 4.3 every process a step starts ends with it (next amendment).

## Amendment: the builder runs without a sandbox (slice 4.3; replaced by ADR-0058)

No longer in force since slice 4.10: agents have no shell on this machine and the checks run in the same closed box ([ADR-0058](0058-closed-box.md)). Kept for the process group and the kept snapshot, which stay.

Decided by the owner on 2026-12-22.

- **What.** Real builds run on native Windows with the person's own rights. Claude Code's command sandbox does not support native Windows; WSL2 would have it, but needs a second system, a second sign-in and the project cloned inside it. The owner first chose WSL2, then went back to Windows alone to keep the setup simple.
- **What stands in for it.** Only a writer's issue reaches the agents and a person approves the spec; the stage guard refuses known dangerous commands and saved sign-ins; the builder cannot commit, and hooks do not run; the gate uses a clean checkout and an allowlisted environment; everything a step starts ends with it, and the spine checks and commits only after it is gone; the integrity check compares git, the job folders and the watched settings, and holds every job that was touched.
- **The group cannot be left early.** On Windows a small launcher waits until it is in the step's job object before it starts `claude` or the checks. If the helper that holds the job ends before the spine asks it to, Windows ends the step's processes, possibly with exit code 0, so the spine refuses that step's result.
- **A killed spine does not skip the check.** The snapshot before a step, and what the spine wrote since, are kept in `~/.xype` while the step runs. If a run ends in the middle of a step, the next command that runs or changes any job compares first and holds the job, and every job that was touched, on a difference (`runs.jsonl`, branches, HEAD and the user's settings are left out there: people change those between runs).
- **What the owner accepts.** A builder's command, or code it wrote and the checks run, can:
  - read any file the person can read, and every environment variable but the billing and code-host ones and, since slice 4.8, those whose names say they hold a sign-in, such as `NPM_TOKEN` (the checks get only an allowlist);
  - use the network and the sign-ins saved on the machine: push to GitHub, call `gh`, start another `claude` outside the turn and cost caps;
  - write outside the worktree, where only the watched places are noticed;
  - delete or forge the kept snapshot and then end the spine, or start a process through another service (a scheduled task), which outlives the step; both could hide a change or forge an approval.

  The guard's command matching is a tripwire. Text from outside also reaches the builder through installed packages and tool output, not only through issues.
- **When to look again.** Before the factory takes issues from people who cannot write to the repository, before auto-merge (phase 10), and before a public release.

## More information

ADR-0042 (spine), ADR-0012 (paid-API guard).
