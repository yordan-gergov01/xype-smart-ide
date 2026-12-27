# .factory

This project's overlay for the XYPE software factory. It overrides the standards pack.

| File                | What                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| `config.json`       | Parallel jobs, review rounds, and model, turn and budget caps per stage; an optional `verify` block (`address`, `model`, `max_turns`, `max_budget_usd`) names the test deployment where merged work is checked in a browser, with `preview` for the address of pull requests and `sign_in` for a sign-in page; an optional `explore` block (`model`, `max_turns`, `max_budget_usd`, `max_minutes`, `max_proposals`) lets `explore` look for problems there; an optional `retro` block (`model`, `max_turns`, `max_budget_usd`, `max_proposals`) lets `retro` propose changes to this folder from the last jobs |
| `risk.json`         | Project risk rules: `{ "name", "band", "paths": [globs] }`; they add to the pack's rules and never lower them |
| `checks.sh`         | The gate: the project's checks, run on a clean checkout of each build, so it installs what it needs; exit 0 passes                     |
| `deep-checks.sh` | Optional slower checks, run after `checks.sh` for changes on the medium and high risk bands; exit 0 passes |
| `agents/<agent>.md` | Optional project notes for one agent; appended to the pack's prompt, never replacing it                       |
| `jobs/`             | One folder per job: `job.json` (written only by the factory) and the stage outputs. Git-ignored               |

People edit these files and commit them; a job reads them from the commit it started from. Agents cannot change this folder: the stage guard refuses it. A new pack version never overwrites these files; compare with the pack's templates and apply what you want by hand.
