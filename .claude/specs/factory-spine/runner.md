# Spec: runner seam, slice 3.4

ADR-0041, brief §4 and §5.4. Scope: the seam that runs one stage's agent, its real adapter, a fake, a fake `claude` executable and the Node network guard. Not here: worktrees and the orchestrator that turns results into job events (3.5–4.x), prompt files and agents (3.5).

## Seam

```ts
interface StageRun {
  readonly prompt: string;             // the task, passed as the positional argument
  readonly systemPromptFile?: string;  // appended with --append-system-prompt-file
  readonly model: string;
  readonly permissionMode: 'default' | 'acceptEdits' | 'plan' | 'dontAsk';
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
  readonly cwd: string;                // the job's worktree
}

interface StageResult {
  readonly sessionId: string;
  readonly claudeCodeVersion: string | null;
  readonly subtype: string;            // success, error_max_turns, error_max_budget_usd, ...
  readonly isError: boolean;
  readonly numTurns: number;
  readonly durationMs: number;
  readonly estimatedCostUsd: number;   // total_cost_usd, an estimate
}

interface ClaudeRunner {
  run(stage: StageRun, signal: AbortSignal): Promise<StageResult>;
}
```

The result carries metadata only: never the result text, messages or errors from the stream.

## Real adapter: `ClaudeProcessRunner`

- Spawns `claude -p <prompt> --output-format stream-json --verbose --model … --permission-mode … --max-turns … --max-budget-usd … --restricted --tools <file tools> --settings <pack json> --strict-mcp-config [--mcp-config <box server>] --disallowedTools <stage rules> <FIXED_DENY> [--allowedTools …] [--append-system-prompt-file …]` without a shell, in `cwd` (stage guard: `.claude/specs/factory-pack/spec.md`). Never `--bare` (hooks must run) and never `bypassPermissions`.
- The executable is `{ file, args }` with an absolute `file` and no default: only a composition root names the real `claude`, so no test can start it by accident. A `.cmd` or `.bat` launcher is refused, because it needs a shell.
- Every argv value (prompt, model, tool rules, file paths) is refused when it is empty or starts with `-`; the prompt is at most 4000 characters.
- The child's environment drops every `ANTHROPIC_*`, `CLAUDE_CODE_USE_*` and `AWS_BEARER_TOKEN_BEDROCK` variable, so a run uses the user's own sign-in (API-key mode stays off, ADR-0041). XYPE never reads them; a sign-in token (`CLAUDE_CODE_OAUTH_TOKEN`) passes through unread.
- Reads stdout through a line splitter (LF or CRLF, lines over 1 MiB dropped unread) as newline-delimited JSON. The `system`/`init` line must come first and report `apiKeySource: "none"`; anything else, a missing value, or a result before init stops the run (`RunnerRefusedError`). The `result` line gives the result (session id must be a UUID); a second result is an error. Other lines are counted, not parsed. The last 4 KiB of stderr is kept on `RunnerError.stderrTail` for local diagnosis, never in the message and never forwarded.
- The `result` line decides: an error stop (max turns, budget) returns `isError: true`, whatever the exit code. No `result` line → `RunnerError` with the exit code. The abort signal ends the whole process tree (`taskkill /T` on Windows, the process group elsewhere) → `RunnerAbortedError`; `SIGKILL` follows after a grace period. A run also settles a grace period after `exit` when a grandchild keeps the pipe open. A command that cannot start → `RunnerError`.

## Fake runner and fake `claude`

- `FakeRunner` replays a recorded session file in-process with the same parser; it is what spine tests use.
- `fake-claude.mjs` is an executable stand-in for the real binary: it checks the flags the adapter must pass, prints a recorded session and exits 0, or 1 when the result is an error. Tests run the real adapter against it.
- Recorded sessions in `src/testing/recordings/` are synthetic for now, written to the documented message shapes; real recordings of sample repos replace them once the owner records them by hand.
- One contract suite runs against both runners.

## Network guard

`tools/vitest-network-guard.mjs`, listed in every package's `setupFiles` (a repo check enforces it): refuses TCP, TLS, UDP, DNS and `fetch` to any host but this machine, and any child process named `claude`, `claude.exe` or `claude.cmd` (or a shell running it); patched exports are synced to named imports. It records every refusal and fails the test that swallowed one. What a child process does on the network is not covered; the fake `claude` makes no network calls.
