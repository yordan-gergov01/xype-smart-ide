# factory-pack

The XYPE standards pack (ADR-0043): the stage guard every stage run carries (ADR-0041), the overlay templates `init` writes, the risk rules, and the agents (definitions and prompts). Specs: [stage guard](../../.claude/specs/factory-pack/spec.md), [init](../../.claude/specs/factory-pack/init.md).

## Public interface (`src/index.ts`)

| Export | What |
|---|---|
| `stageGuard({ worktree, node? })` | `{ settings, deny }` for one run: the inline JSON for `--settings` and the fixed deny rules; `PackError` when a path is relative or the hook fails its self-test |
| `FIXED_DENY` | Permission rules appended to every stage's `--disallowedTools` |
| `BLANKED_VARIABLES` | Provider and endpoint variables the settings set to `""` |
| `STAGE_GUARD_HOOK`, `STAGE_GUARD_POLICY` | Absolute paths of the PreToolUse hook and of its policy, which the box server asks about changed files |
| `FILE_TOOLS`, `SHELL_TOOLS`, `BOX_SERVER`, `BOX_TOOL` | The built-in tools agents can have, the shells they never have, and the names of the spine's box server and its tool |
| `overlayFiles()`, `defaultConfig()`, `PACK_VERSION` | What `xype-factory init` writes into `.factory/`: `config.json` (brief §3 models and §3.14 limits), `checks.sh` (fails until filled in), `install.sh`, `box.Dockerfile` and `box.json` for the closed box (ADR-0058); the spine's `setup` and `init` fill them from the project's manifests when they can; and `README.md`; templates in `src/templates/overlay/` |
| `defaultRiskRules()` | The floor of risk rules (ADR-0044): auth and secrets, data and migrations, infra and CI, AI prompts and agent config, and `.factory/` are high; dependency files are medium |
| `agentDefinition(name)`, `agentPrompt(name)`, `AGENT_NAMES`, `REVIEW_LENSES` | Each agent's config stage (the `verifier`'s limits come from the config's `verify` block, the `explorer`'s from `explore`, the `retro`'s from `retro`, the `triage`'s from `triage`), permission mode, allowed tools and output file, and its prompt in `src/agents/<name>.md`, with `src/agents/shared/project-docs.md` (read the project's documentation first) after every one but the `explorer`'s and the `retro`'s, which see no code; only the test writer and the builder edit outside `.xype-out/` or run commands, and those only in the box. A project's `.factory/agents/<name>.md` is appended to the prompt, never replacing it |
| `PackError` | Base of the pack's errors |

The spine's `ClaudeProcessRunner` calls `stageGuard()` itself for each run; nothing else wires it.

## The hook

`src/hooks/stage-guard.mjs` (entry) and `stage-guard-policy.mjs` (decisions) use Node built-ins only and are started by absolute path with `--worktree <folder>`, outside any worktree. The entry denies (exit 2) unless the policy allows; the pack starts it once with a known-deny and a known-allow call before use. File tools stay inside the worktree, away from `.factory/`, `.git/`, Claude Code settings and hooks, `.mcp.json`, `.env` files and the Claude Code config folder. The only other tool is the box's (ADR-0058); every shell and every tool it does not know is refused, and so is any call naming a paid model endpoint (`src/hooks/paid-api-hosts.txt`, a copy of `tools/paid_api_hosts.txt` kept equal by a test).

Before the first real job the owner runs [the stage guard check](../../docs/runbooks/stage-guard-check.md).

## Tests

```bash
npm test -w factory-pack
```
