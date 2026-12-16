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
