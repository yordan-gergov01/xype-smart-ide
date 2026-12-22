# First real run (slices 4.0b and 4.1)

The first time the factory runs your own `claude`: one small job up to spec approval. It uses your Claude plan (at most the intake and spec caps from `.factory/config.json`, $1 + $3 by default). Only the owner runs it, by hand.

## Before

1. Run [the stage guard check](stage-guard-check.md), all eight checks. If one fails, stop here.
2. From the repo root, on an up-to-date `master` with a clean tree:

   ```powershell
   node packages/factory-spine/src/cli.ts auth
   ```

   It must print `claude: found` and `sign-in: claude.ai`. If not: `node packages/factory-spine/src/cli.ts login`.

3. GitHub CLI is installed and signed in as you (`gh auth status` exits with 0). The factory reads issues through it and never reads its sign-in.

## The run

1. On GitHub, open a small issue in this repository yourself and give it the `factory` label. Title: `Say what auth prints in the spine README`. Body: `Add one sentence to packages/factory-spine/README.md saying that 'xype-factory auth' prints only whether claude is found and its sign-in method.` Note its number, `<n>` below. Then create the job; it refuses an issue that is closed, unlabelled, or opened by someone without write access:

   ```powershell
   node packages/factory-spine/src/cli.ts create <n>
   ```

   `.factory/jobs/issue-<n>/issue.md` now holds the title and body between two marker lines. Later edits on GitHub do not reach the job.

2. Run it:

   ```powershell
   node packages/factory-spine/src/cli.ts run issue-<n>
   ```

   Read the plan it prints (base commit, models, caps) and answer `y`. It runs intake, then the spec writer, and stops at `spec-approval / waiting-human`. Ctrl+C at any point stops the running stage; the job stays where it was.

   While it runs, do not commit, switch branches or edit git config in this repository: the integrity check would count that as the stage's doing. Fetching is fine.

## Check

| What | Pass when |
|---|---|
| The terminal | Two lines per agent (model and caps, then outcome, turns and cost); no `failed` line (a failed line names the reason) |
| `.factory/jobs/issue-<n>/intake.md` | Starts with `DECISION: accept` and has a summary, affected areas and a risk guess. With `needs-info`, `resume issue-<n>` asks for your answers |
| `.factory/jobs/issue-<n>/spec.md` | Has a title, numbered acceptance criteria and the other sections of the template |
| `.factory/jobs/issue-<n>/runs.jsonl` | Two lines, metadata only (ids, turns, cost), no text from the issue or the spec |
| `git status` in the repo | Clean: the job wrote nothing outside the git-ignored `.factory/jobs/` |
| `git worktree list` | One extra worktree under `~/.xype/worktrees/` on `factory/issue-<n>` |

## If a line says `changed outside the job`

A stage changed something outside its worktree (git hooks or config, a branch, a job file, the stage guard, your Claude Code or git settings). The job needs a person and `run` refuses until you clear it.

1. Do not resume yet, and do not commit in this repository.
2. Look at each name the line lists (also in `.factory/jobs/<id>/integrity-hold.txt`): `git/hooks/...`, `git/config`, `ref/refs/heads/...`, `jobs/<id>/...`, `pack/hooks/...`, `user/...`. Undo what the stage changed.
3. Then either cancel the job, or delete `integrity-hold.txt` and `resume` it. Report what you found to the session.

## After

Read the spec as you would before approving a real one: are the criteria checkable, are the named files real? You can try `request-spec-changes issue-<n>` and `run issue-<n>` once; it costs one more spec run. Build does not run for real until slice 4.3, so then cancel the job, which also removes its worktree, and close the issue on GitHub:

```powershell
node packages/factory-spine/src/cli.ts cancel issue-<n>
git branch -D factory/issue-<n>
```

Send the session the Claude Code version (`claude --version`), the total cost, and anything that failed or looked wrong.
