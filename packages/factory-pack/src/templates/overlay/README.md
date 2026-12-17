# .factory

This project's overlay for the XYPE software factory. It overrides the standards pack.

| File | What |
|---|---|
| `config.json` | Parallel jobs, review rounds, and model, turn and budget caps per stage |
| `risk.json` | Project risk rules: `{ "name", "band", "paths": [globs] }`; they add to the pack's rules and never lower them |
| `checks.sh` | The gate: the project's checks, run in the job's worktree after each build; exit 0 passes |
| `jobs/` | One folder per job: `job.json` (written only by the factory) and the stage outputs. Git-ignored |

People edit `config.json` and `checks.sh` and commit them. Agents cannot change this folder: the stage guard refuses it. A new pack version never overwrites these files; compare with the pack's templates and apply what you want by hand.
