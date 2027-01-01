# Watch for factory issues (slice 4.1)

`watch` turns new GitHub issues into jobs and runs each up to spec approval, on your Claude plan. Only the owner runs it, by hand, after [the first real run](first-real-run.md) went well.

## Before

1. From the repo root, on an up-to-date `master` with a clean tree.
2. `node packages/factory-spine/src/cli.ts auth` prints `claude: found` and `sign-in: claude.ai`.
3. `gh auth status` exits with 0.

## Which issues enter

An issue becomes a job only if all of these hold. Otherwise `watch` prints `issue-<n> skipped: <reason>` and leaves it until the next watch.

| Check | Why |
|---|---|
| Open, with the `factory` label | Brief §3.11 |
| Opened by someone with write, maintain or admin access | Only writers can edit its text; a label added by a triager or an issue template is not enough |
| At most 256 characters in the title and 65,536 in the text, with an https link | Strict parsing |
| No job for it yet | One job per issue; a cancelled or rejected job is not retried |
| No open job with the same title | The same work may have come in twice; `create <n>` starts it anyway |
| An issue, not a pull request, in the repository `origin` names on github.com | `gh` is always told the host and repository |

`watch` starts nothing from [Jira](jira.md): a person reads each ticket first.

To bring in someone else's issue, open it again yourself and label that one.

## Run

```powershell
node packages/factory-spine/src/cli.ts watch
```

It prints the base commit, the models and caps, and asks `Start watching? [y/N]`. After `y` it polls every 60 seconds and runs new issues one at a time, at most five per watch. For each one, it prints the agents' lines and then `issue-<n>	spec-approval	waiting-human`.

| You see | Do |
|---|---|
| `watch: … trying again` | A poll failed (offline, `gh` signed out); it retries at the next poll and gives up after 10 failures in a row |
| `issue-<n> not read: …` | That issue could not be read; it is tried again at the next poll, and skipped for this watch after three failures |
| `changed outside the job` | The watch has stopped; follow the section of that name in [the first real run](first-real-run.md) |
| `watch started 5 jobs` | Review those specs, then start `watch` again |

Ctrl+C stops the running stage and the watch; press it once and wait for the clean-up, which can take a minute. The job stays where it was; `run issue-<n>` continues it later.

While a watch runs, do not commit, switch branches or edit git config in this repository, since the integrity check would count that as a stage's doing and stop the watch. Commands that change a job (`create`, `approve-spec`, `cancel`, ...) are refused until the run ends.

## After

Approve or send back each spec (`approve-spec`, `request-spec-changes`) at a terminal. `watch` never goes past spec approval.
