# 0064 — What the evaluation counts: numbers and fixed words, noted where they happen

- Status: Proposed
- Date: 2026-12-30
- Deciders: project owner
- Brief reference: §2.8, §3.11, §5.1
- Changes: ADR-0047 (two new events, more fields), ADR-0053 (what the observer hears)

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
- **Troubles:** one word from a list (`docker`, `git`, `code-host`, `browser`, `claude`, `lock`) with the stage, whenever something outside the agents' work failed or a cut-off run was recovered. The message stays on the machine. A `docker` or `git` trouble can also come from the project or from what an agent left: from outside they look the same.
- **Unknown is not zero.** What nobody counted is null in the hub, so older jobs are left out of a number and do not pull it down.

Not chosen: 2 keeps what the factory promises not to keep. 3 needs another service, and its events can carry prompts and file names that would have to be filtered.

### Consequences

- Good: a new number needs no new way of transport.
- Good: old hubs and spines go on working. A newer spine's events wait set aside until the hub is updated (ADR-0053).
- Bad: `agent_runs` gets sixteen columns that are null for older runs.
- Bad: somebody who knows the project's notes can check a guess against the digest.
- Bad: a Claude Code that does not tell of repeated requests looks like one that had none.
- Bad: troubles before a job exists, such as an issue source that does not answer, are not noted; that comes with the sources (stage 3).

### Confirmation

`run-facts.test.ts`, `orchestrator-facts.test.ts`, the runner's contract test, `cli-hub.test.ts` (nothing of an issue, a spec, a path or a session in what is sent); in the hub `test_events_api.py`, `test_models_privacy.py` and the store's contract test against Postgres.
