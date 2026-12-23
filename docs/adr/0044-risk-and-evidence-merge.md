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

This replaces two statements above. The gate runs in a fresh detached checkout of the job's commit, not in the worktree, so nothing uncommitted or ignored can help it pass. On Windows the checks run in a job object that ends with the gate, so no background process outlives it (ADR-0041). `checks.sh` is the job's base copy, whose digest the integrity check compares. Added escape hatches (skipped tests, silenced checkers) put the change in the high band; test cases removed from a file that stays, and lowered thresholds, are for the reviewers.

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
