# 0064 — What the evaluation counts: numbers and fixed words, noted where they happen

- Status: Proposed
- Date: 2026-12-30
- Deciders: project owner
- Brief reference: §2.8, §3.11, §5.1
- Changes: ADR-0047 (four new events, more fields, two reports), ADR-0053 (what the observer hears)

## Context and problem statement

The dashboard has to show how well agents and the factory work, and why (slices 2.3 and 2.4). Turns, time, cost and transitions are kept already. Tool calls, tokens, which instructions an agent had, what a box used and what failed on the machine are not, and cannot be found out later.

## Considered options

1. **The spine notes them as they happen, in the job's `runs.jsonl`, and sends the same to the hub.**
2. Keep whole sessions and count afterwards.
3. OpenTelemetry from Claude Code to a collector.

## Decision outcome

Chosen option: **1**. Spec: [evaluation](../../.claude/specs/evaluation/spec.md).

- **Per agent run:** calls by tool (six fixed words), requests Claude Code had to make again by reason (four words), tokens of all models, the version of Claude Code, and a digest of the instructions. The digest covers the pack's prompt and the project's notes, so a change of either is a new version; it is 12 hex digits and tells no text.
- **A run without a result** is reported too, with why it ended and the spine's own count. Its cost is an upper estimate, as for the limits (ADR-0061).
- **Per run of the checks:** how it ended, how long it took.
- **Per box:** how long the install took and whether it worked, the most memory, processor time, and whether something was ended for want of memory. The kernel counts these (cgroup v2, Linux 5.19 or newer); where it does not tell all three, they are absent.
- **Troubles:** one word from a list (`docker`, `git`, `code-host`, `browser`, `claude`, `lock`; since ADR-0068 also `tracker`) with the stage, whenever something outside the agents' work failed or a cut-off run was recovered. The message stays on the machine. A `docker` or `git` trouble can also come from the project or from what an agent left: from outside they look the same.
- **Per lens and round:** how many blockers, majors and minors it raised and how many of them the refuter rejected, told once the round is settled. When the refuter fails, nothing is told.
- **Per document of an agent:** whether its form was right (slice 2.3).
- **The report** (`GET /api/v1/evaluation`) counts over the jobs that ended in the window, with their whole history, so one job never shows half. Its meanings are those of the CLI's `scores`, except that a merged job without a recorded run is left out of the medians. Each share comes with what it is a share of. There is no total score.
- **A number about jobs is a yes, a no or not known, per job.** One table of those answers gives both the share and the list of jobs behind it, so the two cannot differ (slice 2.4). Filters by agent, model and stage ask for one run that fits all of them.
- **Origins of a poor result are signs, not causes.** Code counts what the records show and the page groups it by what it may point to; no agent and no weight decides. What no record shows (the project's architecture, too little context) is named as unknown.
- **The system report** (`GET /api/v1/system`) counts what happened in the window in every job, open ones too, and the queue as of now. It is about other jobs than the evaluation, and says so.
- **A report has a deadline** (12 seconds, the wait for a place included), after which it answers 503 and gives its place back.
- **Unknown is not zero.** What nobody counted is null in the hub, so older jobs are left out of a number and do not pull it down.

Not chosen: 2 keeps what the factory promises not to keep. 3 needs another service, and its events can carry prompts and file names that would have to be filtered.

### Consequences

- Good: a new number needs no new way of transport.
- Good: old hubs and spines go on working. A newer spine's events wait set aside until the hub is updated (ADR-0053).
- Bad: `agent_runs` gets sixteen columns that are null for older runs.
- Bad: somebody who knows the project's notes can check a guess against the digest.
- Bad: a Claude Code that does not tell of repeated requests looks like one that had none.
- Bad: a review that was cut off after its outcome was told, but before the job moved on, runs again and is told twice; both count.
- Bad: troubles before a job exists, such as an issue source that does not answer, are not noted; that comes with the sources (stage 3).

### Confirmation

`run-facts.test.ts`, `orchestrator-facts.test.ts`, the runner's contract test, `orchestrator-judgements.test.ts`, `cli-hub.test.ts` (nothing of an issue, a spec, a path or a session in what is sent); in the hub `test_events_api.py`, `test_models_privacy.py` and the store's contract test, which holds the memory and the Postgres report to one count made by hand (`server/tests/support/evaluated_jobs.py`); `server/tests/support/contracts/reports.py` compares every number with its list of jobs, and `test_report_definitions.py` fails for a number without a definition in `docs/interfaces.md`.
