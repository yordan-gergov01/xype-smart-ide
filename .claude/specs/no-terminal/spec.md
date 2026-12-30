# Spec: runs without a terminal (stage 1, slice 4.9)

Covers requirements 3.2, 6t (limit of 100 turns), 7r (retry policy) and 3.1-18 (abandoned locks) of the [list](../roadmap/requirements.md). Builds on the panel (`factory-panel`), the orchestrator and the closed box. Decisions: ADR-0060, ADR-0061 (limits).

## Slices

| Slice | Content | Requirements |
|---|---|---|
| 1a | Run, check before the merge, watch and stop from the IDE; what happens now on the job's page; recovery of an abandoned lock | 3.2-2 to 3.2-5, 3.2-7 to 3.2-10, 3.1-18 |
| 1b | Limits: 100 turns, a limit for the whole job, no progress, three corrections, failed checks once more without a build | 3.2-6, 6t, 7r |
| 1c | Setup, test account and sign-in without a terminal, so no ordinary step needs one | 3.2-11 |

## What exists and stays

- The command line decides everything. The panel already takes decisions by running its commands with dialogs in the place of the terminal's questions (`decisions.ts`). A run gets the same treatment: no second way to start a job.
- `run.lock` is held for a run and for every decision, and the integrity check compares a step that was cut off with its record before anything goes on (`checkCutOffSteps`). Recovery removes a lock nobody holds, then does the same comparing.
- After checks that needed a person `resume` runs them again without a build.

## 1a

### A run is a program of its own

The panel starts the factory's command line with the Node that comes with the IDE, or the one on `PATH`, without a shell and without a terminal, and talks to it over Node's channel between processes. A run in the extension host itself would block the IDE, and could not end cleanly when the window closes.

| Message | From | Meaning |
|---|---|---|
| `{ say: text }` | program | a line for the person |
| `{ ask: text, id }` | program | a question; what was said before it belongs to it |
| `{ answer: boolean, id }` | panel | the person's answer; only the open question's id counts |
| `{ stop: true }` | panel | the same as Ctrl+C |

- The channel counts as a person only when the panel started the program: the word `--panel` without a channel is refused. The stage guard already refuses agents the factory's commands, and since ADR-0058 they have no shell at all.
- When the channel closes (the IDE ends or reloads), the program stops as after Ctrl+C: it ends `claude` and the box, compares, and gives the job free. The program is started detached: Windows would otherwise end it together with the IDE, before its clean-up.
- The questions are dialogs: the plan with models, limits and what will be published, then Run or nothing. Nothing is spent before the yes.
- One program per command and job; a second start says that it runs already.

### What happens now

While a job runs, the spine writes `activity.jsonl` in the job's folder, new for every run: `{ at, kind, text }`.

| Kind | Text |
|---|---|
| `now` | who or what begins to work: a step, an agent with its model, the checks, or the browser that proves the criteria |
| `step` | the lines a run says today: the agent, its model and limits, how it ended, the gate |
| `tool` | the agent's tool and its target: a path in the worktree, or the name of a command of the project |
| `stop` | why the run ended |

- It never holds what an agent writes, reads or thinks, no contents of files, no search patterns and no words of a command, which can hold anything. Paths outside the worktree show as "outside the project". Text is made printable and cut, and a line that looks like it holds a sign-in value is replaced by a note.
- It stays on this machine, like every file of a job, and never goes to the hub.
- At most 2000 lines and 512 KiB a run; then only `now` and `stop` are added.
- The integrity check expects the file to change: nothing is decided from it.
- The page shows the agent at work and since when, and the last 200 lines. Activity reaches the open page as a message, so the page is drawn anew only when the job itself changes: no click is lost, and git is not asked again for every line.

### Stop

"Stop" on the page of a running job asks nothing: the job stays where it was and "Run" goes on with it. "Cancel" is offered again once it has stopped. A job that the window's own watch runs can be stopped too, which ends the watch. A run started elsewhere (a terminal, another window) cannot be stopped from here; the page says so.

### Recovery

- A lock names the process, when it began to hold it, and a random word. Whoever holds one removes only its own. It also names the system, since WSL and containers have process ids of their own: a lock from another system is never judged here. A lock is **abandoned** when its process no longer runs, or when the computer has been running for a shorter time than it had when the lock was written, which its clock cannot change. A lock of the old form, a process id alone, is judged by its process only.
- The page of such a job says that the last run was cut off, and offers "Recover". It removes exactly the lock that was judged: a lock with other text stays. Then the cut-off step is compared, and the job is ready or held, with the reason. Boxes left behind are removed when Docker runs; without Docker recovery still works, and the next run removes them.
- An agent of a killed run must not go on writing. On Windows its process group ends with the program; elsewhere the step's launcher ends its group when the spine is gone. A test shows it on every system.
- `recover <id>` does the same on the command line. It refuses while the process runs.
- `job.lock`, held for the moment of one write, is judged and removed the same way.
- Another program that got the same process id makes the lock look held. The page then names the process id and since when; ending that program, or a restart of the computer, settles it. No job's lock is ever taken from a process that may still work. The explorer's own lock is taken over after five hours (ADR-0060).

## 1b

- **100 turns** per agent run is the default for the builder (120 before, in this repository's own config too); smaller defaults stay. A project may set up to `JOBS.maxTurns`.
- **The whole job** has limits too: turns, cost and working time over all its runs, from `job` in `.factory/config.json`, with defaults in `packages/config`. A retry, a new spec, a stop and a resume never start them anew. When one is reached the job needs a person, who sees what was used and may allow as much once more ("Allow more", `allow-more`); that decision is an event of its own in the job's history.
- **Every run is counted**, also one that was stopped (with the calls that were seen) or killed (with all turns and money it was allowed, and an hour at most). The page and the plan show what is used.
- **No progress**: an agent that makes the same call of a tool eight times with nothing new written in between is stopped. When the checks fail in the same way as before the last build, a person is asked.
- **Three corrections** after the first failed checks by default, from the project's config at the base commit, so no agent can change it.
- **Checks once more**: while the last thing that happened is failed checks, a person can run them again instead of a build ("Check again without a build", `check-again`). What a stopped build made since is dropped, with every other edit in the job's worktree, which the question says. Checks that ran out of time stop for a person at once, since a build cannot repair a busy machine; "Try again" there runs only the checks.
- **A clean-up that hangs** after the IDE is gone ends after five minutes, since nobody is left to stop it.
- At every limit the worktree, the change, the logs and the reason (`last-problem.md`) stay.

## 1c

Decision: ADR-0062. The commands stay the ones of the command line; `--panel` now also takes typed answers.

- **Questions** say what they want: a yes, one line, a line that does not show, or several lines. The IDE shows a box for each line, and first a dialog with what the command said before it. A closed box ends the command, as Ctrl+C does; it is never an empty answer. What is typed goes to the program that asked, is never written to the output, and is no part of a message.
- **Setup** runs behind the panel. Afterwards the Setup view lists what a first job still lacks, each with the click that settles it: Claude's sign-in, GitHub's, Source Control for a commit, or what to do. It looks again after a sign-in and on "Refresh"; it asks nobody on its own when the IDE starts.
- **Claude's sign-in** is `claude auth login` without a terminal: Anthropic's page opens in the browser, and nothing the program prints is read. When nothing came of it, the IDE offers the same sign-in in a terminal, which shows the address.
- **GitHub's sign-in** is `gh auth login --web` without a terminal: it prints a short code, which the IDE shows, copies and pastes nowhere itself. The page that opens is fixed in the settings of the product; a program cannot name another. `gh` keeps the sign-in.
- **The test account** is saved and deleted from the Setup view.
- `explore` and `retro` start from the IDE as well.

## Not in this stage

Several jobs at once (stage 6). The dashboard's view of these numbers (stage 2).

## Acceptance

1. A job goes from "Run" to the spec's approval and on to the pull request without a terminal, with the fake runner.
2. Closing the IDE in the middle of a step leaves no `claude`, no box and no lock, and the job goes on with "Run".
3. After the program is killed the page offers "Recover"; what the cut-off step changed outside the job is found.
4. A live process never loses its job's lock.
5. Activity holds nothing an agent wrote: a test feeds a session with secrets in contents, commands and paths.
6. Real use: the owner's first complete job (stage 2).
