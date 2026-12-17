# 0043 — Standards pack and a per-project overlay

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §2.3, §2.4

## Context and problem statement

Every project the factory runs on needs the same agents, templates and review rubric, plus things only that project knows: how to run its checks, which paths are risky, its own conventions. Copying everything into each project makes updates impossible; keeping everything central ignores what each project needs.

## Decision drivers

- One versioned source for the shared parts.
- Project-specific parts live in the project, under review like its code.
- Upgrading a project to a new pack version is explicit.

## Considered options

1. **A versioned `packages/factory-pack`, plus a `.factory/` overlay in each project, created by `xype-factory init`.**
2. Everything copied into each project.
3. Everything central, configured through the hub.

## Decision outcome

Chosen option: **1**.

- **Pack** (`packages/factory-pack`, its own SemVer): templates (spec, ticket, PR), agent definitions per stage, review lenses with a severity rubric, risk and merge criteria, conventions, Claude Code hooks, a `checks.sh` template.
- **Overlay** (`.factory/` in the project, committed except `jobs/`): `checks.sh`, risk rules, standards overlay (additions and overrides), `config` (parallel jobs, review rounds, turn and budget caps, models per stage), and the pack version it targets.
- **`init`** writes the overlay from the pack's templates; an upgrade shows the diff and the human applies it.
- The spine reads the pack, then applies the overlay; the overlay wins.

### Consequences

- Good: one place to improve agents and rubrics; projects stay in control of their checks and risks.
- Bad: two layers to understand; the effective configuration must be printable (`xype-factory config`).

### Confirmation

Tests for `init` and for the merge of pack and overlay; this repository carries its own `.factory/` from slice 3.5b.

## Pros and cons of the options

### Pack plus overlay

- Good: shared and local parts each in their right place.
- Bad: a merge step to test.

### Copy per project

- Bad: drift; no upgrades.

### Central via the hub

- Bad: the factory would need the hub; project checks would leave the project's review.

## More information

ADR-0042 (spine), ADR-0044 (risk rules).
