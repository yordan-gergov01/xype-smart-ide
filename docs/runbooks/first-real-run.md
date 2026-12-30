# First real run (slices 4.0b and 4.1)

The first time the factory runs your own `claude`: one small job up to spec approval. It uses your Claude plan (at most the intake and spec caps from `.factory/config.json`, $1 + $3 by default). Only the owner runs it, by hand.

## Before

1. Run [the stage guard check](stage-guard-check.md), all its checks. If one fails, stop here.
2. From the repo root, on an up-to-date `master` with a clean tree:

   ```powershell
   node packages/factory-spine/src/cli.ts auth
   ```

   It must print `claude: found` and `sign-in: claude.ai`. If not: `node packages/factory-spine/src/cli.ts login`.

3. Docker Desktop runs. The agents that run commands, and the checks, do so only in a closed box.
4. GitHub CLI is installed and signed in as you (`gh auth status` exits with 0). The factory reads issues through it and never reads its sign-in.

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

   Read the plan it prints (base commit, models, caps) and answer `y`. For other models answer `n` and choose them in *Factory* > *Setup* > *Models*, or with `set-model <step>=<model>`. It runs intake, then the spec writer, and stops at `spec-approval / waiting-human`. Ctrl+C at any point stops the running stage; press it once and wait for the prompt to come back, which can take a minute (if it hangs longer, Ctrl+C again ends it). The job stays where it was.

   While it runs, do not commit, switch branches or edit git config in this repository: the integrity check would count that as the stage's doing. Fetching is fine.

## Check

| What | Pass when |
|---|---|
| The terminal | Two lines per agent (model and caps, then outcome, turns and cost); no `failed` line (a failed line names the reason) |
| `.factory/jobs/issue-<n>/intake.md` | Starts with `DECISION: accept` and has a summary, affected areas and a risk guess. With `needs-info`, `resume issue-<n>` asks for your answers |
| `.factory/jobs/issue-<n>/spec.md` | Has a title, numbered acceptance criteria and the other sections of the template |
| `.factory/jobs/issue-<n>/runs.jsonl` | Two lines per agent, one when it began and one when it ended, metadata only (ids, turns, cost), no text from the issue or the spec |
| `git status` in the repo | Clean: the job wrote nothing outside the git-ignored `.factory/jobs/` |
| `git worktree list` | One extra worktree under `~/.xype/worktrees/` on `factory/issue-<n>` |

## If a line says `changed outside the job`

A stage changed something outside its worktree (git hooks or config, a branch, a job file, the stage guard, your Claude Code or git settings). The job needs a person and `run` refuses until you clear it. For anything but a job file, `run` refuses every job, also after you cancel this one.

1. Do not resume yet, and do not commit in this repository.
2. Look at each name the line lists (also in `.factory/jobs/<id>/integrity-hold.txt`): `git/hooks/...`, `git/config`, `ref/refs/heads/...`, `jobs/<id>/...`, `pack/...` and `panel/...` (the factory's own files; expected if you updated the IDE after a run was cut off), `user/...`, `xype/explore-unattended` ([what to delete](explore.md)), `xype/models` (the models you chose: delete `models/<project>.json` in `~/.xype`, or in `XYPE_HOME` if you set it, and choose again). Until then you can only cancel the job. Undo what the stage changed.
3. Then delete `integrity-hold.txt` and either `resume` the job or cancel it. Report what you found to the session.

## If the terminal was closed or the spine was killed

`run` says the job is locked: press "Recover" on the job's page, or run `xype-factory recover <id>`; it refuses while a factory command still runs. Then `run` again. The first command that runs or changes a job then compares the job folders, git hooks and config with what they were when the cut-off step began, and holds every job that was touched.

## After

Read the spec as you would before approving a real one: are the criteria checkable, are the named files real? You can try `request-spec-changes issue-<n>` and `run issue-<n>` once; it costs one more spec run. You can also approve it and `run` on: the test writer (up to $5 by default), the builder (up to $10 per build) and the gate then run for real, their commands in a closed box (ADR-0058), then the reviewers, the refuter and the risk assessor (up to $2 per lens, $1.50 and $1). An agent whose document has the wrong form is asked once more, at the same cap; the terminal says so and why. Before that second run starts, `run` names the repository it will publish to: at the end the spine pushes `factory/issue-<n>` there and opens a pull request, which is public when the repository is. Your base commit must already be on GitHub's default branch. A change under `.github/workflows` also needs `gh auth refresh -s workflow` once.

Agents get no environment variable that names a sign-in to something else, such as `NPM_TOKEN`, and the box gets none at all, so a project that installs from a private registry does not work yet.

In the pull request, check that the evidence matches `.factory/jobs/issue-<n>/`, that the status `factory/evidence` is green, and that `ci-ok` passes. If the run was cut off after the push, the check `factory-evidence` may have failed before the status came: `run` again, then re-run the failed check on GitHub. Then `merge issue-<n>`, or merge it on GitHub and `mark-merged issue-<n>` ([checking it once deployed](verify.md) is a step of its own); or send it back with `request-spec-changes issue-<n>`.

To stop instead, cancel the job, which also removes its worktree, and close the issue and any pull request on GitHub:

```powershell
node packages/factory-spine/src/cli.ts cancel issue-<n>
git branch -D factory/issue-<n>
```

Send the session the Claude Code version (`claude --version`), the total cost, and anything that failed or looked wrong.
