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

- **Runner seam.** `ClaudeRunner` starts one stage with a prompt file, model, tool allow- and deny-lists, turn and budget caps, and a working directory, and returns the parsed result and its stream. The real adapter spawns `claude -p --output-format stream-json --verbose`; it never passes `--bare`, so the project's hooks apply.
- **Fake runner.** Replays recorded stream-json sessions. Both adapters pass one contract suite. Tests and CI only use the fake. A Node network guard in the vitest setup refuses every non-local host, like the Python one (ADR-0012), and comes with the runner in slice 3.4.
- **Worktrees.** The spine creates `factory/<id>` branches and worktrees itself and removes them when a job ends.
- **Accounts.** XYPE never touches, reads or stores Claude OAuth tokens, never modifies the binary, and never resells or pays for usage. API-key mode (option 2) stays off until the owner approves it. Personal use and dogfooding first; written clearance from Anthropic before a public release.
- **Cost.** `total_cost_usd` is shown as "estimated cost"; limits are `--max-turns` and `--max-budget-usd`, set per stage in `.factory/config`.

### Consequences

- Good: per-stage limits, tools and models; a crash of one stage does not lose the job (the spine owns the state).
- Good: the whole pipeline is testable without a model.
- Bad: XYPE depends on CLI flags and the stream-json format; the adapter records the CLI version per job and the contract suite catches format drift.
- Bad: the account question is open until Anthropic answers (plan R1).

### Confirmation

The runner contract suite passes for the fake and, run by hand by the owner, for the real adapter; CI has no path to Anthropic's hosts (`server/tests/architecture/test_network_guard.py` now, the Node guard's test with slice 3.4, `tools/paid_api_hosts.txt`).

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
