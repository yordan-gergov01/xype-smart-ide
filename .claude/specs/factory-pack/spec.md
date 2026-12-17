# factory-pack — stage guard (slice 3.5a)

ADR-0041 (runner, amendment "the stage guard"), ADR-0043 (pack), rule 07. Slice 3.5b adds `xype-factory init` and the `.factory/` overlay.

## Goal

Before any agent runs, every stage run carries a guard that callers cannot remove:

- agents' file tools stay inside their worktree;
- agents never run the factory's human commands, merge, approve, push or change git config or remotes;
- agents never write `.factory/` (job state), git internals, Claude Code settings or hooks, `.mcp.json` or the pack;
- agents never read `.env` files or the Claude Code config folder;
- a worktree's own Claude Code settings (`env`, hooks, permissions, MCP servers) are not loaded.

## Seams

| Export (`factory-pack`) | What |
|---|---|
| `stageGuard({ worktree, node?, hookFile? })` | `{ settings, deny }` for one run; `PackError` when a path is relative or the hook fails its self-test |
| `FIXED_DENY` | Permission rules appended to every stage's `--disallowedTools` |
| `BLANKED_VARIABLES` | Provider and endpoint variables the settings set to `""` |
| `STAGE_GUARD_HOOK` | Absolute path of `src/hooks/stage-guard.mjs` |

The spine depends on the pack. `ClaudeProcessRunner.run` builds the guard itself for each stage (`cwd` must be absolute), so no caller can leave it out; `claudeArgs(stage, guard)` always adds:

```
--setting-sources user --settings <json> --strict-mcp-config --disallowedTools <stage rules> <FIXED_DENY>
```

## Pack settings (inline JSON)

- `hooks.PreToolUse`: matcher `*`; command = the absolute Node executable; args = the absolute hook path and `--worktree <folder>`. Never `${CLAUDE_PROJECT_DIR}`, which is the agent-writable worktree.
- `disableAllHooks: false`, so a user-level `true` cannot switch the hook off.
- `permissions.disableBypassPermissionsMode: "disable"`.
- `env`: every `BLANKED_VARIABLES` name set to `""` (defence in depth; the `apiKeySource` check stays the gate).
- No path rules in the settings: there a `./` rule would anchor at the settings source. Path rules go in `--disallowedTools`.

## Hook

`stage-guard.mjs` is the entry: it denies (exit 2) unless the policy module loads, reads stdin and allows. It runs on every start, never behind `import.meta.main`. `stage-guard-policy.mjs` holds the decisions; Node built-ins only, nothing imported from the worktree. A denial prints a short reason, never the command or a path.

| Tool | Denied when |
|---|---|
| `Edit`, `Write`, `MultiEdit`, `NotebookEdit` | no path field; any path field that is not a non-empty string; any path (as given, and with links of its nearest existing folder resolved) outside the worktree, a network or device path, or with a `.factory` or `.git` segment, `.claude/settings*.json`, under `.claude/hooks/`, `.mcp.json`, a `.env` file (not `.env.example`), in the pack or the Claude Code config folder (`CLAUDE_CONFIG_DIR`, `~/.claude`, `~/.claude.json`) |
| `Read`, `NotebookRead`, `LS`, `Grep`, `Glob` | a path outside the worktree, a network path, a `.env` file, the config folder or the pack; `Read` without a path; a `Glob` pattern or `Grep` glob that is absolute, climbs with `..`, or names `.env` or `.claude` |
| `Bash`, `PowerShell` | the command names the factory CLI or pack, a human command, `.factory`, git internals or `.gitconfig`, `gh`, a git `push`/`fetch`/`config`/`remote`/`update-ref`/`symbolic-ref`/`tag`/`replace` subcommand, `git branch -f/-d/-m`, `rev-parse --git-dir`-style lookups, `git -c`, `--no-verify` or `commit -n`, Claude Code config (any `.claude` path except a worktree-relative `rules`, `agents`, `commands`, `skills` or `specs` that does not climb with `..`), a `.env` file, a token name, a bare `env`/`printenv`/`set`/`export` or an environment listing, or a network path |
| any other tool | checked by its fields: a string `command` as a shell command, any path field as a write |

Paths compare case-insensitively on Windows. Network and device paths (`\\host\…`, `//host/…`, `\\?\…`) and names ending in a dot or space are refused before any file access; links are resolved only for a path that passed as written.

## Known limits

- Shell commands are not confined to the worktree; they run with the user's rights and the matching is best effort. Plain commands can write the shared git folder's hooks and config (through `git rev-parse` output or a glob), move shared refs, write shell profiles or rewrite `job.json` with valid content. Plan follow-ups: the spine's integrity check after each stage (before the first real job), then a sandbox.
- The user's sign-in token is in the agent's environment; listing commands are refused, other ways to print it are not.
- `Grep` inside the worktree may read a `.env` file that is neither hidden nor git-ignored.
- The project's own hooks do not run in stage runs; for this repository that drops the paid-host and destructive-command guards (plan follow-up: load `tools/paid_api_hosts.txt` into the guard).
- The builder can still write `CLAUDE.md`, `.claude/agents/` and `.claude/commands/` in its worktree; the review and risk stages see that in the diff.
- Five behaviours are not documented and cannot be shown with the fake runner; the owner checks them by hand before the first real job ([runbook](../../../docs/runbooks/stage-guard-check.md)):
  1. `--settings` loads with `--setting-sources user`;
  2. hooks from `--settings` run in `-p` mode, with their `args`;
  3. denials hold under `acceptEdits` and `dontAsk`;
  4. `""` in the settings `env` acts as unset.

## Tests

- `decide()` table: every row above, allowed neighbours (`.env.example`, `app.factory.ts`, `.claude/rules/`, `git commit -m`, `env NODE_ENV=test npm test`), Windows case, a link into `.factory` (skipped visibly where links need rights), network paths, names ending in a dot or space, brace patterns, every path field, unknown tools, git subcommands only in command position.
- The hook as a process: bad JSON, empty input, unknown shape, no `--worktree` → 2; denial → 2 with nothing of the call in stderr; allow → 0.
- `stageGuard()`: settings shape, absolute hook path and worktree, no `${CLAUDE_PROJECT_DIR}`, blanked names; refuses relative paths, a missing hook and a hook that allows everything.
- Runner: `claudeArgs` always carries the flags and `FIXED_DENY` after the stage's rules; a relative `cwd` is refused; the fake `claude` refuses a run without the guard.
