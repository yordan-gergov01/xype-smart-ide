# Project setup (slice 3.7)

ADR-0043 (amendment), ADR-0044 (gate). The owner's requirement (2026-12-24): the factory works for the development of any project, at once, quickly and easily.

## Goal

`xype-factory setup`, or *Set Up Factory* in the panel, takes a project from nothing to ready for its first job in one command that may be run again at any time. It spends nothing, commits nothing and pushes nothing.

## Steps

1. The folder must be the top of a git repository with a commit; otherwise it says what to do and writes nothing.
2. **Checks.** `detectChecks` reads the manifests git knows and proposes `checks.sh` and the closed box ([isolation](../isolation/spec.md)): `box.Dockerfile` with the toolchain's official image, `install.sh` and the commands in `box.json`. The person agrees, or types the checks and what installs the libraries. For a toolchain it does not know, or a mix other than Node.js with Python, it asks for the name of an image. Without an answer the template stays, which fails. Files a person has filled in are never touched; missing ones and the `.gitignore` line for the jobs are added, also after a setup that was cut off.
3. **Report.** One line per need, each with its fix: settings valid, committed and the same as in the folder, Claude sign-in, Docker running, GitHub reached, push access, issues on, the current commit on the default branch, the label `factory`. How many documentation files the project has is reported too, and a project without any gets a note: agents start from the documentation ([orchestrator](../orchestrator/spec.md)). Squash merging that is not allowed is a note only: `mark-merged` works without it.
4. **Label.** Created on GitHub only after a yes to a question that names the repository, and offered only to someone with write access.
5. **Trial.** After a yes, the checks run once on the current commit in a new box, as the gate runs them, and the box is removed. A failure shows the last 40 lines: a project whose checks fail before any change would pay for builds that can never pass.

   The trial runs the project's code, so it has the integrity check of a job's step around it: a change to git's config or hooks, another job, a branch, the pack, user settings or the project's own `.factory/` and `.gitignore` is written to `trial.hold.txt` beside the worktrees, and every command but `cancel` and `finish-unverified`, which end a job, refuses until a person has looked and deleted it. A trial that was cut off is compared by the next command. While it runs, or while it is held, no job starts, not even one of a `watch` that was already open.

Ctrl+C at a question stops the command. Exit code 0 only when nothing is left to do and the trial passed or was declined.

## Detection

| Toolchain | Manifest | Runs |
|---|---|---|
| Node.js | `package.json` | npm, pnpm, yarn or bun by lockfile or `packageManager`; the scripts `lint`, `typecheck`, `type-check`, `check-types`, `build`, `test` that exist |
| Python | `pyproject.toml`, `requirements.txt`, `setup.py` | uv, poetry or pip in a fresh environment; ruff, mypy, pytest or Django's own tests when the project is set up for them; a tool the project does not install itself is added |
| Go, Rust, .NET, Maven, Gradle | their own | the toolchain's own test command, with the project's wrapper when it has one |
| PHP, Ruby | `composer.json`, `Gemfile` | their `lint` and `test` scripts, PHPUnit; RuboCop, RSpec or `rake test` |
| anything else | `Makefile` | `make check` or `make test` |
| none of these | | the commands the person types |

- Folders up to three deep; at most 50 are read per toolchain and 20 are checked. A workspace, or the parent of a .NET, Maven or Gradle build, speaks for the folders below it. Samples, fixtures, templates, docs, vendored folders and the `android` and `ios` shells of an app are left out.
- Text from the project never becomes shell text: commands are fixed, script names come from the fixed list, and a folder name outside letters, digits, space, `.`, `_` and `-` is left out.
- The person sees, before the question, each folder without tests and each folder with a manifest that nothing checks. An empty result is never a passing gate, and neither is a script with only comments or `set`.
- Each typed line runs on its own, from the project's folder: `cd` or a variable does not reach the next line.

## Spend guard

`run` and `watch` refuse, before they ask and before anything is spent, while the committed `checks.sh` is the template or empty.

## Limits

- Checks that end the setup program itself can also delete the record of the trial; then only the lock, if it is left, tells. After a trial that was cut off, changed branches and user settings are not compared, as after a cut-off step of a job.
- The commands for Node.js and Python were run for real; those for the other toolchains are tested as text and `sh -n` only. The trial is what proves them in a project.
- A project unpacked from an archive brings its own `.git/config`, which git obeys in part; like the panel, use setup only on a folder you trust.
- The code host is github.com. GitLab, Bitbucket and GitHub Enterprise are not supported yet.
- The languages' tools come with the box's image; the trial shows what is missing. Maven and Gradle builds run offline after the install and can miss a plugin that only the checks use.
- Services the checks need (a database) have to be in the image and be started by `checks.sh` itself.

## Tests

`detect-checks.test.ts` (each toolchain, `sh -n` on every script, hostile names), `cli-setup.test.ts` (each step, partial overlays, the trial's integrity check, the spend guard), the `CodeHost`, `InboundSource` and `IssueSource` contracts.
