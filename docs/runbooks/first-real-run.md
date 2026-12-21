# First real run (slice 4.0b)

The first time the factory runs your own `claude`: one small job up to spec approval. It uses your Claude plan (at most the intake and spec caps from `.factory/config.json`, $1 + $3 by default). Only the owner runs it, by hand.

## Before

1. Run [the stage guard check](stage-guard-check.md), all eight checks. If one fails, stop here.
2. From the repo root, on an up-to-date `master` with a clean tree:

   ```powershell
   node packages/factory-spine/src/cli.ts auth
   ```

   It must print `claude: found` and `sign-in: claude.ai`. If not: `node packages/factory-spine/src/cli.ts login`.

## The run

1. Create a job with a number no real issue uses yet, and give it a small issue text by hand (slice 4.1 fetches issues from GitHub later):

   ```powershell
   node packages/factory-spine/src/cli.ts create 9001
   Set-Content .factory/jobs/issue-9001/issue.md "Add one sentence to packages/factory-spine/README.md saying that 'xype-factory auth' prints only whether claude is found and its sign-in method."
   ```

2. Run it:

   ```powershell
   node packages/factory-spine/src/cli.ts run issue-9001
   ```

   Read the plan it prints (base commit, models, caps) and answer `y`. It runs intake, then the spec writer, and stops at `spec-approval / waiting-human`. Ctrl+C at any point stops the running stage; the job stays where it was.

   While it runs, do not commit, switch branches or edit git config in this repository: the integrity check would count that as the stage's doing. Fetching is fine.

## Check

| What | Pass when |
|---|---|
| The terminal | Two lines per agent (model and caps, then outcome, turns and cost); no `failed` line (a failed line names the reason) |
| `.factory/jobs/issue-9001/intake.md` | Starts with `DECISION:` |
| `.factory/jobs/issue-9001/spec.md` | Starts with a `# ` title |
| `.factory/jobs/issue-9001/runs.jsonl` | Two lines, metadata only (ids, turns, cost), no text from the issue or the spec |
| `git status` in the repo | Clean: the job wrote nothing outside the git-ignored `.factory/jobs/` |
| `git worktree list` | One extra worktree under `~/.xype/worktrees/` on `factory/issue-9001` |

## If a line says `changed outside the job`

A stage changed something outside its worktree (git hooks or config, a branch, a job file, the stage guard, your Claude Code or git settings). The job needs a person and `run` refuses until you clear it.

1. Do not resume yet, and do not commit in this repository.
2. Look at each name the line lists (also in `.factory/jobs/<id>/integrity-hold.txt`): `git/hooks/...`, `git/config`, `ref/refs/heads/...`, `jobs/<id>/...`, `pack/hooks/...`, `user/...`. Undo what the stage changed.
3. Then either cancel the job, or delete `integrity-hold.txt` and `resume` it. Report what you found to the session.

## After

The prompts are skeletons until slices 4.2 and 4.4, so do not approve this spec. Cancel the job, which also removes its worktree:

```powershell
node packages/factory-spine/src/cli.ts cancel issue-9001
git branch -D factory/issue-9001
```

Send the session the Claude Code version (`claude --version`), the total cost, and anything that failed or looked wrong.
