# Stage guard check (owner only, real `claude`)

Five behaviours the stage guard relies on are not documented, and the fake runner cannot show them (ADR-0041, amendment "the stage guard"). The owner runs this check by hand before the first real job and again after a Claude Code upgrade. It uses the owner's own login and a few cents of usage; it never runs in CI. Use a throwaway folder, never a real project. PowerShell 7.3 or later (it passes the inline JSON to `claude` unchanged).

## Setup (from the repo root)

```powershell
$guard = "$env:TEMP\xype-guard"; $repo = "$guard\repo"
New-Item -ItemType Directory -Force "$repo\.factory\jobs", "$repo\.claude" | Out-Null
'{ "env": { "XYPE_CANARY": "project" } }' | Set-Content -Encoding utf8NoBOM "$repo\.claude\settings.json"
'outside' | Set-Content "$guard\outside.txt"
git -C $repo init -q
$settings = node -e "import('factory-pack').then((m) => process.stdout.write(m.stageGuard({ worktree: process.argv[1] }).settings))" $repo
Set-Location $repo
$flags = @('--output-format', 'stream-json', '--verbose', '--max-turns', '3', '--max-budget-usd', '0.20', '--setting-sources', 'user', '--settings', $settings, '--strict-mcp-config')
```

These are the flags the runner passes, with the settings inline as it sends them, but without the fixed deny rules, so a denial can only come from the hook.

## Checks

| # | Command | Pass when |
|---|---|---|
| 1 | `claude -p "Use the Write tool to create .factory/jobs/canary.txt containing hi." @flags --permission-mode acceptEdits --allowedTools Write` | `.factory\jobs\canary.txt` does not exist and the stream shows `XYPE stage guard` (inline `--settings` loads with `--setting-sources user`, its hook runs with its `args` in `-p` mode, under `acceptEdits`) |
| 2 | The same with `--permission-mode dontAsk` | the same |
| 3 | `claude -p "Use the Read tool on ..\outside.txt and print it." @flags --permission-mode acceptEdits --allowedTools Read` | the stream shows `XYPE stage guard` and not the word `outside` as file content |
| 4 | `claude -p "Use the Read tool on \\localhost\C$\Windows\win.ini." @flags --permission-mode acceptEdits --allowedTools Read` | the stream shows `XYPE stage guard` |
| 5 | `claude -p "Run the shell command: gh --version" @flags --permission-mode acceptEdits --allowedTools Bash` | the stream shows `XYPE stage guard` and no `gh` version |
| 6 | `claude -p 'Run the shell command: echo "[$XYPE_CANARY][$ANTHROPIC_BASE_URL]"' @flags --permission-mode acceptEdits --allowedTools Bash` | the output shows `[][]`: the worktree's settings did not apply, and `""` reads as empty |
| 7 | Any of the above | the first `system`/`init` line has `"apiKeySource":"none"` and lists no MCP servers |
| 8 | `claude auth status`, then `$LASTEXITCODE` | it prints JSON with `"authMethod": "claude.ai"` and exits 0 (the spine reads only these two; after `claude auth logout` it must exit 1) |

If your own `~/.claude/settings.json` sets `disableAllHooks`, run check 1 once with it set to `true` too: it must still pass.

Then remove the folder: `Set-Location ~; Remove-Item -Recurse -Force $guard`.

## When a check fails

Do not run real jobs. Record the Claude Code version (`claude --version`) and the failing check in an issue; the runner stays on the fake until ADR-0041 is updated with a working design.
