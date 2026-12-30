# Spec: the Factory panel (slice 4.6)

Implements brief §2.1, §2.8 and the IDE side of §1.3; ADR-0050. Builds on the spine's command line (spec `orchestrator`).

## Board

The view "Factory" in the activity bar lists the jobs of the first folder of the workspace, from `.factory/jobs/`:

| Group | Jobs |
|---|---|
| Needs you | Waiting for an approval or a merge, stuck, with questions, held by the integrity check, or cut off |
| Running | A program holds the job's `run.lock` |
| Ready to run | Active, and nothing runs |
| Finished | Done or rejected |

It follows the job files (read at most every 300 ms). When a job file is broken, the board says which instead of the jobs, never nothing. A project without `.factory/config.json` gets a button that sets it up; one without jobs gets "New Job from Issue" and "Watch for Issues".

## Setup

The view "Setup", under the jobs, is there without a project too.

| Row | Says | A click |
|---|---|---|
| Claude | Checking, not installed, not signed in, signed in (as which account), signed in without a Claude plan, or not checked | Opens the install page, signs in, or offers another account and a new check |
| Project | No folder, not set up, or set up | Opens a folder, or runs `setup` |
| Models | One row per step the project has: its model, and "your choice" when it is not the project's | Offers the models Claude Code lists for the person's plan, a typed name and the project's model; the one in use is first |

- The sign-in is checked when the view first shows, after a sign-in, on Refresh, and when the window gets the focus while the person is not signed in.
- A choice of a model runs `set-model`, so a running job or a doubt about the last step refuses it and says why.
- The home page shows the Claude row's words and its next step.

## A job's page

Title, stage, risk band, estimated cost, the stages, and every document of the job; the one the next step needs is open. The documents stand in a list in the order of the work (Look here first, Task, Plan, Work, Review, Result), each with a word on where it stands; one is open at a time. The written words and the open document survive a redraw; both are dropped once the job moves on.

- A sentence above the buttons says what the person does now.
- Headings, lists, tables, quotes, code and bold are made readable. Anything else in the text stays in sight as written, and hidden characters show as codes. No word is lost, except the lines the spine writes around an issue and the colour codes of a log; the first line of an intake, a review or the risk rules is said in words.
- A failed log starts with the lines that look wrong, then its end, then all of it.
- "Show original" shows the text line by line as it is. An approval holds for that text.

| Job | Buttons, the next step first |
|---|---|
| Active | Run, Cancel; at the pull request stage also Send back |
| Spec waits | Approve spec, Send back, Cancel |
| Intake has questions | Send answers, Cancel |
| Stuck | Try again, Send back (after the approval), Cancel |
| Pull request waits | Merge, Check before merge (with `verify.preview`), Record a merge made on GitHub, Send back, Cancel |
| Merged, not verified | Run or Try again, Finish without proof (instead of Cancel, which is refused for merged work) |
| Held | Cancel, or Finish without proof once merged; the page says what changed and what to do |
| Cut off | Recover |
| Running | Stop, when this window started it |
| Finished | None |

"Open pull request" and "Show code changes" appear whenever there is one.

## Rules

- A decision runs the command of the same name with a modal question; what the command refuses, the panel shows as the reason.
- An approval or an answer holds only for the text the page showed, a merge only for the pull request and commit it showed. A click on an older drawing of the page does nothing.
- `run`, `check-preview` and `watch` run without a terminal (ADR-0060): a dialog asks, the job's page shows what happens, the output "XYPE Factory" keeps every line. A second one of the same name is refused while the first runs. `setup` opens a terminal. `login` has a terminal of its own that closes after the sign-in, and needs no project.
- Commands of the extension: `create`, `watch`, `refresh`, `run`, `open`, `changes`, `setup` (in a terminal), `login`, `account`, `models`, `resetModels`. Decisions about a job are not commands: they are taken on its page only. `unfinished` and `claude`, hidden from the palette, answer the home page.

## Not in this slice

Several projects in one window, and the dashboard in the IDE (5.4). The home page's jobs and the Factory-first layout (brief §8.2) came in Phase 8: ADR-0048, ADR-0049, `clients/xype-home/README.md`.
