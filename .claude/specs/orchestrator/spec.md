# Spec: orchestrator, worktrees and the user's Claude sign-in (slice 4.0)

Implements brief §2.9, §3.1–§3.7, §4.5 and ADR-0041/0042. Builds on the state machine (spec `factory-spine`), the runner seam, the stage guard, the gate and the risk rules.

## Commands

| Command | Who | What |
|---|---|---|
| `xype-factory run <id>` | person, interactive terminal | Checks the Claude sign-in, shows the stages with models and caps, asks `y/N`, then runs the job until it waits for a person, needs a person, or ends |
| `xype-factory login` | person | Starts `claude auth login` in this terminal; the sign-in happens in Anthropic's own flow |
| `xype-factory auth` | anyone | Prints whether `claude` is found and the sign-in method (`claude.ai`, `none`, …); nothing else |

`run` refuses without an interactive terminal, without `claude`, or with any sign-in method but `claude.ai` (API-key mode stays off, ADR-0041). Ctrl+C stops the running stage; even when `claude` or the checks end normally after it, no event is sent, the job stays where it was and `run` continues it. The plan shown before the question comes from the committed config and writes nothing; the job starts from the base commit shown there. SIGTERM stops like Ctrl+C. `cancel` and `mark-merged` remove the job's worktree.

## Finding `claude`

In order: `XYPE_CLAUDE_PATH` (must be absolute), the native installer's place (`~/.local/bin/claude`, `claude.exe` on Windows), then absolute `PATH` entries (relative entries and `.` are skipped). `.cmd`/`.bat` launchers are skipped (the runner refuses them). The sign-in status comes from `claude auth status` run with the runner's environment (billing variables removed); the spine reads only its exit code and `authMethod`, never prints or stores the rest, and never reads credentials.

## Worktrees

- One per job: `<xype home>/worktrees/<project folder name>-<8 hex of its path>/<id>` on branch `factory/<id>`, from the project's `HEAD` at the first `run` (the base commit). `<xype home>` is `XYPE_HOME` or `~/.xype`.
- The overlay is read from the base commit (`git show <base>:.factory/…`), never from a worktree: `config.json`, `risk.json`, `checks.sh` and `agents/*.md`. A copy goes to `.factory/jobs/<id>/base/`, outside the worktree, and the gate runs that `checks.sh`.
- `.xype-in/` and `.xype-out/` are excluded through the common git folder's `info/exclude`. A build whose commits add either is a failed stage.
- The worktree is removed when the job is done or rejected; the branch stays.
- Tests use real git in temporary repositories (no network); there is no fake, because every orchestrator test needs real commits.

## Stage input and output

Agents cannot read `.factory/` (stage guard), so before every agent run the spine empties and rewrites `<worktree>/.xype-in/` and empties `.xype-out/`. After the run it reads only the expected file from `.xype-out/`, refuses links, non-files, empty or oversized files (256 KiB) and a wrong first line, and copies it into the job folder. A missing or invalid file is a failed stage (`stage.failed`, needs-human).

| Stage | Agent(s) | Inputs in `.xype-in/` | Output → job folder | First line |
|---|---|---|---|---|
| intake | intake | `issue.md` | `intake.md` | `DECISION: accept\|needs-info\|reject` |
| spec | spec-writer | `issue.md`, `intake.md` | `spec.md` | `# ` title |
| build | builder | `spec.md`, `gate.log` after a failed gate, and `review/` while a review's changes are open | `build.md`, plus commits on `factory/<id>` | — |
| review | reviewer-code, -tests, -security, -ux by band | `spec.md`, `build.md`, `changes.diff` | `round-N/review-<lens>.md` | `VERDICT: PASS\|CHANGES` |
| review | refuter (only when a lens says CHANGES) | the round's lens reviews, `spec.md`, `changes.diff` | `round-N/refute.md` | `VERDICT: PASS\|CHANGES` |
| risk | risk-assessor | `spec.md`, `build.md`, `rule-band.md`, `changes.diff` | `risk.md` | `BAND: low\|medium\|high` |

- Lenses: low → code, tests; medium → adds security; high → all four on the review stage's high-risk model. The band is the job's rule band.
- The refuter's verdict is the round's verdict. CHANGES sends the job back to build (at most 2 rounds, then needs-human, from the state machine).
- The risk band sent is the higher of the assessor's band and the rule band: the assessor may only raise (ADR-0044).
- Gate: the base copy of `checks.sh` with `XYPE_BASE_SHA`; the log goes to `gate.log`. A pass sends `gate.passed` with the rule band of `git diff --name-only <base> HEAD` over the pack's rules plus the overlay's. After 3 failed gates in a row the stage fails.
- A build with no commit beyond the base, or whose branch no longer contains the base, fails the stage.
- After every agent the worktree must be on `factory/<id>` with nothing uncommitted; only the builder may move HEAD. The gate's commit is recorded as `gate-head`; review and risk fail on any other HEAD. After each gate run the worktree is reset to HEAD (tracked changes undone, untracked files removed; ignored and excluded files stay).
- `changes.diff` is `git diff <base> HEAD`, cut at 200 KiB.
- Around every step and between steps the integrity check compares the shared git folder's hooks, config, HEAD and `info/` files, the worktree's git link, every ref but `factory/<id>` and those others move (remote-tracking, prefetch, stash), every job folder file the spine did not write, and the watched user-level files; a change fails the stage and leaves `integrity-hold.txt`, which makes `run` refuse until a person deletes it (slice 4.0b). Real runs stop before build until slice 4.3.
- Each agent run appends one metadata line to `runs.jsonl` (stage, agent, session id, turns, cost, duration, outcome); never text.

## Agents (pack)

`factory-pack` defines each agent: its config stage, permission mode, allowed tools and output file, and its prompt `agents/<agent>.md`, passed with `--append-system-prompt-file`. A project may add text in `.factory/agents/<agent>.md`; it is appended, never replacing the pack's text. The spine writes the joined file into the job folder. In 4.0 the prompts are skeletons; 4.2 and 4.4 write them.

## Out of scope (later slices)

- The `pr` stage: `run` stops at `pr` with a message until slice 4.5 adds the code host.
- GitHub intake and `issue.md` from an issue (4.1); before that `run` uses `.factory/jobs/<id>/issue.md` if a person put one there.
- Parallel jobs.

## Acceptance

1. With the fake runner, a fake gate and a temporary git repository, `run` takes a new job to spec approval; after `approve-spec`, `run` takes it through build, gate, review and risk to `pr` (the Phase 3 exit criterion, with `pr` stopping as above).
2. A failed gate sends the job back to build with the log in `.xype-in/gate.log`; three in a row make it need a person.
3. Review CHANGES upheld by the refuter sends it back to build; the second round's CHANGES makes it need a person.
4. A missing, linked or malformed output fails the stage; the job is not moved otherwise.
5. A risk band below the rule band is raised to the rule band.
6. `run` refuses with `api_key`, `none` or a missing `claude`, and without a terminal; it asks before the first paid stage, and "no" changes nothing.
7. An aborted stage leaves the job active at the same stage.
8. No test starts the real `claude`; the auth adapter passes one contract with its fake.
