# 0044 — Risk bands and merge by evidence

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §3.5–§3.9, §3.12, §3.13

## Context and problem statement

How much review a change needs depends on what it touches. An agent asked to rate its own change's risk can talk it down, and a merge needs proof that the pipeline really ran, not a claim that it did.

## Decision drivers

- Risk cannot be lowered by an agent.
- The merge decision rests on recorded evidence that a check verifies.
- A human merges in v1.

## Considered options

1. **Rule-based bands that an assessor agent may only raise; evidence in the PR and a required `factory/evidence` check.**
2. Agent-assessed risk only.
3. The same review for every change.

## Decision outcome

Chosen option: **1**.

- **Bands.** low, medium, high. Rules from the pack and the overlay map touched paths and kinds of change to a band; auth, data and migrations, infra and CI/CD, and AI prompts are high. The risk-assessor agent may raise the band with reasons, never lower it.
- **Lenses per band.** low: code and tests. medium: plus security or UX by the touched area. high: every lens on the stronger model.
- **Findings.** Each finding names a concrete failure scenario; a refuter agent tries to refute it. At most 2 review rounds, then needs-human.
- **Evidence.** The PR body records the stages, verdicts, gate results, band and reasons; the required status check `factory/evidence` passes only when the record is complete and matches `job.json`.
- **Merge.** Always a human in v1; for high, the owner approves the spec and the merge. Auto-merge for low comes only in Phase 10, after a project opts in and there is data.

### Consequences

- Good: risk is predictable and auditable; a skipped stage blocks the merge.
- Bad: rules need tuning per project; false highs cost review time.

### Confirmation

Tests for the band rules (only up, never down), the evidence check against complete and incomplete records, and the round limit.

## Amendment: the gate and the rule band (slice 3.6, accepted by the owner, 2026-12-17)

- **What the gate trusts.** Only its entry point: the spine runs the base commit's `checks.sh` (written fresh for each run, outside the worktree) and reads `config.json` and `risk.json` from the base commit, never the worktree's copies. What `checks.sh` calls (package scripts, lint and test configs, repository tools) comes from the worktree and can be weakened by the builder; that is why the pack makes `.factory/`, `.claude/` and agent prompts high, and a project's overlay must make its own gate tooling high (this repository's `gate-and-tooling` rule does). The spine passes the job's base commit as `XYPE_BASE_SHA`, so the checks never trust a ref the worktree could move.
- **How it runs.** `ShellGate` starts a shell named by absolute path in the composition root, with `checks.sh` as its argument and the worktree as its folder, without `shell: true`. Paths are compared with links resolved; network and device paths are refused. The checks get an allowlist of environment variables (path, home, temp and system folders, locale, CA bundle paths) plus `CI=true` and `XYPE_BASE_SHA`: no sign-in, GitHub, provider or proxy variables. A timeout or an abort ends the process tree and fails the gate; only exit 0 passes. The log's last 64 Ki characters stay in the job folder.
- **What it cannot stop.** The checks run code the builder wrote (tests, install scripts) with the user's rights, outside the stage guard. They can read files the user can read, credential files and keyrings included, and print them into the log that returns to the builder. On POSIX the spine ends the checks' process group after each run; on Windows a background process started by the checks can outlive a passing gate, because the shell's id may already belong to another program. The spine's integrity check (plan follow-up, required before the first real job) records the worktree's HEAD and tree at `gate.passed` and refuses later stages if they changed, and covers the gate's changes to git hooks, config and refs (remote-tracking refs included). A sandbox (job-local home folder, no network, a Windows job object) comes later.
- **The rule band.** At each gate pass the spine computes the band the rules give the diff (pack rules plus the overlay's, which can add but never lower) and sends it with `gate.passed`; the job's `ruleBand` keeps the highest one seen. Review lenses use it, `risk.assessed` is refused below it, and a job file whose final band is below it is refused. Globs match names that start with a dot. The diff that feeds it (Phase 4) must list both sides of renames, deletions and untracked files, unquoted. `job.json` schema version 2 adds the field.

## Amendment: a clean gate and no leftovers (slice 4.3)

Since slice 4.10 the gate runs in a closed Docker box made from the job's commit ([ADR-0058](0058-closed-box.md)): there is no checkout and no shell of this machine, `install.sh` installs the libraries, and the checks have no network. What the amendment above says the checks could read or leave behind no longer holds.

This replaces two statements above. The gate runs in a fresh detached checkout of the job's commit, not in the worktree, so nothing uncommitted or ignored can help it pass. On Windows the checks run in a job object that ends with the gate, so no background process outlives it (ADR-0041). `checks.sh` is the job's base copy, whose digest the integrity check compares. Added escape hatches (skipped tests, silenced checkers) put the change in the high band; test cases removed from a file that stays, and lowered thresholds, are for the reviewers.

## Amendment: reviews the spine can check (slice 4.4)

- **Verdicts follow from findings.** The spine reads each finding's severity and each of the refuter's answers and refuses a verdict that does not fit them. An agent can still misjudge a finding; it cannot drop one.
- **Security is not settled between agents.** From the medium band on, a security finding the refuter rejects makes the change high risk and stays in the job's record for the person who merges. Considered: stopping the job for a person at once (a second stop before the merge, which a person makes anyway).
- **No luck on the same commit.** After the last round a person's `resume` pays for another build with the findings that stood. Reviewing the same commit again could pass only because the reviewers answered differently. Two rounds stay the limit without a person.
- **Text in the change has no authority.** Agents read code, comments and rules files the builder may have changed. The prompts say so, every lens reports text that tries to steer a reviewer, and a changed `CONTRIBUTING.md` is high like the other files that instruct agents. This lowers the risk of a talked-over reviewer; the person at the merge remains the control.
- **Coverage by number.** The tests lens names a test for every numbered criterion and property, so an uncovered one is a finding and not an omission.
- **UX by touched area.** On the medium band the UX lens joins when a file with a screen extension changed; security always joins.
- **Deep checks are the project's.** Static analysis, counterexample search and mutation testing run from the project's `deep-checks.sh` on the medium and high bands. The pack ships only commented examples: a tool the project did not choose would add a dependency and false alarms. This repository runs the property tests of its job states with ten times the runs there.

## Amendment: the pull request (slice 4.5)

- **Complete means read again.** Before anything leaves the machine the spine reads the record once more: the events since the last approval in order, the approved spec's digest, the gate's commit, every review the band asks for with the same form checks, the refuter's answers, both bands. Anything missing or changed stops the job.
- **One commit, the reviewed files.** The pull request holds a single commit on the job's base with exactly the files the gate and the reviewers saw. Steps in between are not published: nobody reviewed them, and an earlier build may have held something a later one took out.
- **`factory/evidence` is a commit status** the spine sets on that commit through the user's `gh`. It is set after the pull request has the text about that commit, and covers no later commit, so a push by hand to the branch loses it. `job.json` never leaves the machine, so only the spine can compare the two; the status is its word. Anyone who can write to the repository could set one by hand.
- **How it is required.** Not as a required status in the ruleset: that would also block every pull request a person opens, which never gets one. A CI job that always runs asks for the status on `factory/*` branches and is part of the required check `ci-ok`. GitHub runs the workflow as the pull request has it, so a change to the workflow could drop that job, and a branch with another name is taken for a person's; the rules make every change under `.github/` high risk. The check catches a skipped stage, not someone who means to get round it: the control is the person at the merge. A project where every pull request comes from the factory can require the status itself.
- **Exactly what was checked, to where the person was told.** The commit is made from the one the gate passed, by its id. The host is read once, before the question `run` asks. Right before the push the integrity check compares again, since a push cannot be taken back.
- **What else could go along.** The base commit must already be on the host's default branch, so no unpublished commit of the person's goes along. The branch is replaced only while it holds a commit the factory pushed.
- **Agents' text is shown, not acted on.** It stands in code blocks, with hidden characters shown, so GitHub sends no mention, closes no issue and loads nothing. The title stands outside one, so a title with a mention, an issue number, a link or a skip mark is refused when the spec is written. The person's home, temporary and project folders are replaced where they are written in a usual way; the code itself is published as built. The gate's log is never published.
- **Sign-in values.** A spec or a build that holds a value shaped like a known sign-in, or adds an environment file, is refused, and the pull request stage looks once more; this is a net for known shapes, not a scan, and the code can be public before a person has read it. Considered: asking the person before each push (a third stop, for a change whose spec they approved and whose merge they decide; `run` says before it starts where it will publish).
- **The way back.** At the merge a person can send the work back with what should change. The job keeps its band, writes a new spec and replaces its own branch and pull request. The same way is open when the host refuses the work for good. Until the new push the old pull request stays as it was, green included. Work that is merged, or a branch with commits of someone else, cannot be sent back.
- **A merge from the factory** (slice 4.6). `merge` merges only the commit the evidence covers, as one commit, after a person's yes; the host's own rules still decide, and a refusal leaves the job waiting.
- **A merge is recorded only once it happened.** `mark-merged` asks the host, and says so when the merged branch had commits the evidence does not cover.

## Amendment: the reach of a change (slice 9.5, accepted by the owner, 2026-12-27)

The path rules look at where a file stands, not at who uses it. In this repository `errors.ts` is used by 63 files of the spine and was low.

- **Counted by code, before the reviews.** At each gate pass the spine reads the imports of the base commit and counts, for each changed file, the files that use it. From the base commit, so a build cannot make its own reach look smaller. TypeScript, JavaScript and Python at first, with our own reading of import lines: two `git grep` calls, 0.2 seconds for the 400 files with imports here, no dependency and no project code run. Considered: the compilers' own analysis (needs the project installed, one tool per language) and an existing tool such as dependency-cruiser (one language, a dependency that reads the project's own config).
- **From ten direct users on, at least medium.** Then the security reviewer joins and the deep checks run. Direct use counts, not use through others: here 31 of 117 files under `packages/` are used by thirty or more through others, but only 9 by ten or more directly, and those are the ones a person would name. Over the whole repository it is 14 of 272. The number is a first one, to be looked at again with real jobs.
- **Never high, never lower.** High means that the owner alone decides; a count is no reason for that. A small reach lowers nothing: one line in the sign-in has few users and stays high.
- **Imports of types do not count.** The compiler finds what breaks there. Neither do tests: they are what catches a mistake.
- **Unknown is said and changes nothing.** Settings, SQL and other languages do not show in imports, and some names cannot be followed. The record then says "unknown" or "at least". Raising the band for it was considered: most changes hold such a file, so the band would lose its meaning.
- **Read first.** The pull request and the panel list the changed files with a rule of their own and those others use most, with the reason. A file that is not listed is not safe for that reason, and the text says so. The person still reads the diff on the medium and high bands, and still merges every change.

## Amendment: who wrote the tests (slice 4.8, accepted by the owner, 2026-12-27)

- **A changed test is a risk.** The builder gets its tests from another agent (ADR-0042). When it changes or removes a test the project already had, the change is high, like a skipped or deleted one: it may be right, and a person should see it. So is a change to the settings of a test runner, and to the usual ones inside `package.json` or `pyproject.toml` (known by their names, so an unusual one can be missed): tests that stay as they were prove nothing when they no longer run.
- **Findings go to who can settle them.** A finding of the tests lens that stands sends the job to the test writer, the others to the builder. Both count as the same review round.
- **The record names them.** The pull request lists the test files the builder could not change, or the test writer's reason for writing none.

## Pros and cons of the options

### Rules plus raising assessor

- Good: a floor no agent can lower.
- Bad: rules to maintain.

### Agent-assessed only

- Bad: the agent under review sets its own bar.

### Same review always

- Bad: slow for small changes, too light for risky ones.

## More information

ADR-0042 (spine), ADR-0043 (pack and overlay).
