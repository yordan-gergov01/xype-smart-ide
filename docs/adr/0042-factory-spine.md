# 0042 — Spine: state machine, deterministic orchestrator, `job.json`

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §1.2, §2.2, §3

## Context and problem statement

A job moves from a ticket to a merged pull request through fixed stages with human decisions in between (brief §3). Something must hold the job's state, decide which stage runs next, and refuse steps out of order. That can be a Claude session following a skill, or ordinary code.

## Decision drivers

- The stage order and the gates must hold even when an agent misbehaves.
- One writer of a job's state, so it never forks.
- Works without the hub; the hub only mirrors metadata.

## Considered options

1. **A TypeScript spine with a state machine, the only writer of `.factory/jobs/<id>/job.json`, that spawns one runner per stage.**
2. A `/factory` skill inside one Claude Code session that orchestrates.
3. The hub as orchestrator.

## Decision outcome

Chosen option: **1**, because control flow belongs in code: deterministic, testable and out of reach of prompt injection.

- **Package.** `packages/factory-spine`, CLI `xype-factory`.
- **State.** `.factory/jobs/<id>/job.json` holds the stage, history, verdicts, risk band, times and estimated cost. Only the spine writes it, atomically (write to a temporary file, then rename). Stage outputs (`intake.md`, `spec.md`, `build.md`, `round-N/review-<lens>.md`) sit next to it; `jobs/` is git-ignored.
- **Transitions.** The allowed transitions are a table in code. A transition whose preconditions fail (review without a passed gate, merge without complete evidence, more than 2 review rounds) is refused with a typed error, and the job goes to needs-human where the brief says so.
- **Concurrency.** At most `parallel_jobs` (default 3) jobs run at once; each in its own worktree.
- **Events.** Every transition emits a metadata-only event; the hub consumes them from Phase 5 (ADR-0045).
- **Skill.** A `/factory` skill may exist inside Claude Code as a convenience that calls the CLI; it never holds state.

### Consequences

- Good: the pipeline can be tested end to end with the fake runner.
- Good: a crashed agent leaves a consistent job that can resume.
- Bad: more code than a skill; every new stage is a code change.

### Confirmation

Unit tests drive every transition and every refusal through the public CLI or API; an end-to-end test walks a job through all stages with the fake runner (Phase 3 exit criterion).

## Pros and cons of the options

### Spine in code

- Good: deterministic, testable, one writer.
- Bad: less flexible than a prompt.

### Skill-driven session

- Good: little code.
- Bad: the order of steps is a request to a model, not a rule.

### Hub as orchestrator

- Bad: the factory would stop working without the hub, and the hub would need code access.

## More information

ADR-0041 (runner), ADR-0043 (standards pack), ADR-0044 (risk and evidence).
