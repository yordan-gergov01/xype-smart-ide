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

## Amendment: setup proposes the checks (slice 3.7, 2026-12-24)

The factory must work for any project quickly (the owner's requirement). A template that fails until someone writes a script stood in the way, and `run` noticed it only at the gate, after intake, spec and build were paid for.

- `setup` leads a person from nothing to the first job. `init` stays for scripts. Both write a `checks.sh` made from the project's manifests; without a known one, `setup` takes the commands the person types and `init` leaves the failing template.
- Detection only reads, and is fixed code, not an agent: it costs nothing and gives the same answer twice. It proposes; the person agrees, commits the file and owns it. Text from the project never becomes shell text.
- `run` and `watch` refuse a project whose committed checks are still the template.
- Since slice 4.10 setup also proposes the closed box: its image, what installs the libraries and the commands agents may run (ADR-0058).
- The checks can be tried once on the current commit in such a box before any job, after a yes, because they run the project's code. The integrity check of a job's step (ADR-0041) surrounds the trial.
- Agents know a project from its own documentation. The spine looks for it in every job's base commit, by file name, and gives every agent the list; each prompt starts with reading it. Looking is code, so every agent gets the list and the instruction; whether it read the files cannot be proven. Intake's answer must name at least one of them. Only names are listed: the text stays data from the project and changes no agent's task or limits.
- The pack's risk rules put the files that say how a project is checked (Makefiles, build wrappers, test and lint settings) at least in the medium band, since generated checks lean on them.

## Amendment: newer default models, and a person's own (2026-12-27)

The owner asked for both.

- **Defaults.** Intake moves from Fable 5.2 to Sonnet 5.6; spec, build and risk use Opus 5.6; review and refute use Sonnet 5.6, and Opus 5.6 for a review at high risk. The caps stay.
- **Choice.** A person chooses the model of any step, or of all, in the panel's *Setup* view or with `set-model`. The choice is theirs and not the project's, so it is kept outside the repository, in `<XYPE_HOME>/models/<project>.json`, and needs no commit. A step without one uses the project's `config.json`. Turns and budgets stay the project's.
- **When.** From the next command on, also for a job that has begun: the models come from neither the job's base copy nor its worktree. `run` reads them once, so the plan the person agrees to is what runs; a `watch` that already runs goes on with the models it began with. The model of the explorer is part of the permission for unattended nights, so another one ends it.
- **Safety.** Code the factory runs could give its own reviewer a weaker model. So `set-model` is a person's command that the stage guard refuses to agents, it does nothing while a job runs, and the integrity check watches the file: a change during a step holds the job.
- **Which models.** The list comes from the person's own `claude`, never from this repository: the session greeting that Anthropic's Agent SDK reads for `supportedModels()`, without a prompt, so no work is started. Only the models are read from the answer, which also names the account. Asking the Claude API itself would need an API key or the person's token, and both are out (ADR-0041). The greeting is described in the SDK's types, not as a stable contract; when it does not answer, a person can still write a name.
- A name is checked for its form only. Whether the plan has the model shows when it runs; the run then ends before any work and says so.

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
