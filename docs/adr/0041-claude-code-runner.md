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

- **Runner seam.** `ClaudeRunner` starts one stage with a short prompt written by the spine (untrusted text stays in files it points to), an optional appended system-prompt file, model, permission mode, tool allow- and deny-lists, turn and budget caps, and a working directory, and returns metadata only: session id, Claude Code version, subtype, turns, duration and estimated cost. The real adapter spawns an absolute-path `claude -p --output-format stream-json --verbose` without a shell; it never passes `--bare`, so the project's hooks apply, and refuses any argument that starts with `-`.
- **Fake runner.** Replays recorded stream-json sessions. Both adapters pass one contract suite. Tests and CI only use the fake. The Node network guard (`tools/vitest-network-guard.mjs`, in every package's vitest setup) refuses every non-local host like the Python one (ADR-0012), and is a tripwire against accidentally starting `claude`: it refuses executables named `claude`, its npm entry script, `npx` of it and shells running it, and, as a best-effort backstop, points `CLAUDE_CONFIG_DIR` at an empty folder and drops API-key and token variables from the test process (a sign-in in the operating system's credential store may still be found). It is not a sandbox. The real adapter has no default executable; only a composition root names it.
- **Billing.** The child's environment loses every `ANTHROPIC_*`, `CLAUDE_CODE_USE_*` and `AWS_BEARER_TOKEN_BEDROCK` variable. The run must report `apiKeySource: "none"` in its `system`/`init` message before anything else counts; any other or missing value stops it as soon as that message arrives (at most one request may already be out). A user's own sign-in token (`CLAUDE_CODE_OAUTH_TOKEN`), like every other variable, is passed through to the child unread; XYPE never reads, stores or logs it. Known gap until slice 3.5: Claude Code also applies an `env` block from its settings files, and a worktree's `.claude/settings.json` is repository content a stage can write, so a provider switch or gateway URL could come back that way and still report `"none"`. Slice 3.5 runs stages with `--setting-sources` limited to the user's settings and a pack-owned settings file, which closes it.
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

## More information

ADR-0042 (spine), ADR-0012 (paid-API guard).
