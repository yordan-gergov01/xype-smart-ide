# factory-spine

The spine of the XYPE software factory (ADR-0042): each job's state machine, its `job.json`, and the CLI `xype-factory`. Node 24 runs the TypeScript directly; there is no build step. Spec: [.claude/specs/factory-spine/spec.md](../../.claude/specs/factory-spine/spec.md).

## Public interface (`src/index.ts`)

| Export | What |
|---|---|
| `Spine` | `create(issue)`, `get(id)`, `list()`; `send(id, event)` for the spine's own events, `decide(id, event)` for a person's; each refuses the other's, and a refused event leaves the job as it was |
| `JobStore` | The storage seam; `FsJobStore` is the adapter, `MemoryJobStore` (in `src/testing/`) the fake; both pass `src/testing/job-store-contract.ts` |
| `FactoryEvent`, `actorOf` | Every event and who may send it (`spine` or `human`) |
| `Job`, `Stage`, `Status`, `RiskBand` | The job's shape; `job.json` is validated on every read |
| `ClaudeRunner`, `StageRun`, `StageResult` | The runner seam (ADR-0041); `ClaudeProcessRunner` is the adapter, `FakeRunner` and `fake-claude.mjs` (in `src/testing/`) the fakes; both runners pass `src/testing/runner-contract.ts` |
| `Clock`, `systemClock` | The time seam |
| `FactoryError` and subclasses | Every refusal is typed |

## Files

`<project>/.factory/jobs/<id>/job.json` (git-ignored; at most 256 KiB, unknown fields refused). `.factory`, `jobs` and each job folder must be real folders and `job.json` a real file; a link is refused, never followed. Writes go to a new, uniquely named temporary file, then a rename (retried briefly when Windows holds the file); a job is validated before it is written. `job.lock` is held during each change; if a crash leaves it behind, the error names it and a person removes it. One broken job file makes `list` fail with its path, so it is fixed rather than hidden.

## CLI

```bash
node packages/factory-spine/src/cli.ts init --root <project>
node packages/factory-spine/src/cli.ts create 42 --root <project>
node packages/factory-spine/src/cli.ts list --root <project>
```

`init` writes the project's `.factory/` overlay from the pack (`config.json`, `checks.sh`, `README.md`) and adds `.factory/jobs/` to `.gitignore`; it refuses, writing nothing, when an overlay file exists or a path is a link. `parseFactoryConfig` validates `config.json`.

`approve-spec`, `request-spec-changes`, `mark-merged`, `resume` and `cancel` are human decisions and run only at an interactive terminal. That check catches mistakes; it is not a security boundary, because a pseudo-terminal fakes it and an agent with file access could edit `job.json`. Every stage run carries the pack's stage guard, which refuses these commands and writes to `.factory/`; its shell matching is best effort (see the pack's spec).

Exit codes: 0 ok, 1 refused or invalid, 2 usage. An unexpected system error (disk full, no access) prints its stack and also exits 1.

The `bin` entry points at TypeScript, which Node runs only outside `node_modules`; it works as a workspace link. Packaging for installs comes with the IDE (Phase 8).

## Runner

`ClaudeProcessRunner` needs an explicit executable: `{ file, args }` with an absolute `file`. A `.cmd` or `.bat` launcher is refused (it needs a shell); point it at a native `claude` or at `node` plus the package's entry script. It drops every `ANTHROPIC_*`, `CLAUDE_CODE_USE_*` and `AWS_BEARER_TOKEN_BEDROCK` variable from the child's environment and stops a session unless its init message reports `apiKeySource: "none"`. Output lines over 1 MiB are dropped unread. Stage runs never pass `--bare`, and always carry the pack's stage guard (`--setting-sources user`, the pack's `--settings`, `--strict-mcp-config` and the fixed deny rules), so a worktree's own Claude Code settings should not apply (pending the owner's check, [runbook](../../docs/runbooks/stage-guard-check.md)). `cwd` must be absolute; the guard confines file tools to it. Spec: [.claude/specs/factory-spine/runner.md](../../.claude/specs/factory-spine/runner.md).

Aborting a run ends the whole process tree (`taskkill /T` on Windows, the process group elsewhere, then `SIGKILL` after a grace period). A run also ends a few seconds after `claude` exits even if a leftover child holds its output open; on POSIX the process group is then ended, on Windows a leftover may keep running (ADR-0044 amendment).

## Gate and risk

`ShellGate` runs `<shell> <checks.sh>` in a job's worktree: the shell by absolute path, the checks file from outside the worktree with links resolved (the base commit's copy), an allowlisted environment plus `CI=true` and `XYPE_BASE_SHA`, a timeout that ends the process tree, and on POSIX the end of the process group after every run. Only exit 0 passes; the last 64 KiB of output is the log, which stays local. `FakeGate` is the fake; both pass `src/testing/gate-contract.ts`.

`parseRiskRules` validates `.factory/risk.json`; `ruleBand(paths, rules)` gives the highest band of any matching rule and the rule names that set it. `gate.passed` carries that band and the job keeps the highest as `ruleBand`; `risk.assessed` cannot go below it. Spec: [.claude/specs/factory-spine/gate-risk.md](../../.claude/specs/factory-spine/gate-risk.md).

## Tests

```bash
npm test -w factory-spine
```
