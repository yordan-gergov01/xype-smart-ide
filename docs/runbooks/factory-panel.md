# Runbook: the Factory panel

For the owner's check at the end. It uses your Claude plan only where a dialog asks first.

## Start it

- Installed XYPE Factory: open the project folder and trust it. Nothing else to install but Git, GitHub CLI and Claude Code; *Setup* in Factory asks for both sign-ins.
- From this repository: `npm ci`, `npm run build`, then `F5`. This needs Node.js 24.2 or newer on `PATH`.

## Check

| Do | Pass when |
|---|---|
| Start without a project | The home page and *Setup* in Factory say whether you are signed in to Claude, and with which account (compare it with `/status` in Claude Code) |
| Click *Claude* in *Setup* | Not signed in: your browser shows Anthropic's page; when none opens, cancel, and choose *Try in a Terminal*. Afterwards the row says "Signed in as" and your address. Signed in: you can choose another account |
| Click *Build* under *Models*, choose another model | The row says the model and "your choice"; the plan of the next run shows it |
| Click the arrow beside *Models* | Every step has the project's model again |
| Choose a model while a job runs | It says that the job runs, and changes nothing |
| Open Factory in the activity bar | The board shows the project's jobs, or a button to set the factory up or start a job |
| New Job from Issue, with an issue labelled `factory` | The job is under "Ready to run" |
| Run Job | A dialog shows the plan and asks; after "Run" the job is under "Running", and its page says who works now and what it does |
| Stop on that page | Within a minute the job is back under "Ready to run" at the same stage; Run goes on with it |
| Close the IDE while an agent works, wait a minute, open it again | The job is ready to run; no `claude` and no `xype-box` container is left |
| End the factory's `node` in the Task Manager while an agent works | The page says that the run was cut off; Recover makes the job ready again |
| Run a job in a project whose `job.max_turns` is 2, stop it twice while an agent works, run it again | The page says that the job used up its limits, and with which numbers; "Try again" is not there, "Allow more" lets it go on |
| Run a job whose checks fail, press Stop while the builder works, then Check again without a build | Only the checks run |
| Open the job when its spec waits | The spec is open and reads like a document, a sentence says what to do, and the list on the left opens the issue, intake and the rest |
| Show original | The same document line by line as it is, hidden characters as codes |
| Send back with a sentence, then run again | The new spec answers it |
| Approve spec, and answer Cancel in the dialog | Nothing changed |
| Approve spec | The job is ready to run; "Run" in the message starts it |
| Show code changes after the build | The IDE's diff editor shows the files |
| Merge once the checks on GitHub are green | The pull request is merged and the job is under "Finished" |
| Merge while the checks are red or still run (the repository must require them) | A message says GitHub refused; the job still waits |
| Tab through a job's page, and switch to a high-contrast theme | Every button is reachable and visible |

Everything a run says is in the output "XYPE Factory" too (View > Output).
