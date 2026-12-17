# factory-pack

The XYPE standards pack (ADR-0043). Now: the stage guard every stage run carries (ADR-0041). Next: templates, agents, review lenses, risk rules and the `init` templates. Spec: [.claude/specs/factory-pack/spec.md](../../.claude/specs/factory-pack/spec.md).

## Public interface (`src/index.ts`)

| Export | What |
|---|---|
| `stageGuard({ worktree, node? })` | `{ settings, deny }` for one run: the inline JSON for `--settings` and the fixed deny rules; `PackError` when a path is relative or the hook fails its self-test |
| `FIXED_DENY` | Permission rules appended to every stage's `--disallowedTools` |
| `BLANKED_VARIABLES` | Provider and endpoint variables the settings set to `""` |
| `STAGE_GUARD_HOOK` | Absolute path of the PreToolUse hook |
| `PackError` | Base of the pack's errors |

The spine's `ClaudeProcessRunner` calls `stageGuard()` itself for each run; nothing else wires it.

## The hook

`src/hooks/stage-guard.mjs` (entry) and `stage-guard-policy.mjs` (decisions) use Node built-ins only and are started by absolute path with `--worktree <folder>`, outside any worktree. The entry denies (exit 2) unless the policy allows; the pack starts it once with a known-deny and a known-allow call before use. File tools stay inside the worktree, away from `.factory/`, `.git/`, Claude Code settings and hooks, `.mcp.json`, `.env` files and the Claude Code config folder; shell commands that name the factory CLI, human commands, `gh`, pushes, git config or hook bypasses are refused. Shell commands are not confined to the worktree and their matching is best effort; see the spec's known limits.

Before the first real job the owner runs [the stage guard check](../../docs/runbooks/stage-guard-check.md).

## Tests

```bash
npm test -w factory-pack
```
