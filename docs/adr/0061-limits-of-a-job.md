# 0061 — Limits hold for a whole job, and only a person raises them

- Status: Proposed
- Date: 2026-12-30
- Deciders: project owner
- Brief reference: §2.2, §3.14
- Changes: ADR-0042 (transitions), ADR-0044 (the gate)

## Context and problem statement

Every agent run had a limit of turns and money, but a job had none: a retry, a new spec or a stop followed by "Run" started each limit anew. A run that was stopped or killed left no trace of what it used. An agent could repeat one call until its turns were gone, and failed checks went back to the builder also when a build could not help.

## Considered options

1. **The spine notes every run before it begins and adds them up; a job has limits over all its runs; code notices an agent without progress.**
2. Only lower limits per agent run.
3. An agent judges whether the work makes progress.

## Decision outcome

Chosen option: **1**. Spec: [no-terminal, 1b](../../.claude/specs/no-terminal/spec.md).

- **Limits of a job.** Turns, estimated cost and working time of all its runs, and the corrections in a row, from the optional block `job` of `.factory/config.json` at the job's base commit, which no agent can change. Defaults: 600 turns, $60, 480 minutes, 3 corrections. The builder's own limit falls from 120 to 100 turns.
- **What counts.** All agent runs, and the time of the checks. The spine writes a line to `runs.jsonl` before an agent or the checks begin. A run that ends without a result counts with the calls that were seen, and the same share of its budget. One whose spine was killed counts with all the turns and money it was allowed, since nobody knows, and with one hour at most.
- **What is left** bounds the next agent: it gets the smaller of its own limit and the rest. Time is also watched while it works. For the checks it bounds each script (`checks.sh`, then `deep-checks.sh`) and not the making of its box or the install, which have limits of their own; so the last checks of a job can go past its time, and are counted.
- **At a limit** the event `limit.reached` stops the job for a person, with the worktree, the change, the logs and the reason kept. `resume` is refused there. Only `limit.raised`, a person's event, allows as much once more; the history counts how often.
- **No progress.** The same call of a tool eight times with no new edit in between stops the agent. The spine compares digests in memory and writes none of them.
- **Failed checks.** A person is asked when the checks fail in the same way as before the last build, when they run out of time, or after three corrections. `resume` then runs the checks and pays for no build. After a failure that had nothing to do with the change, `checks.again` runs them once more in the place of the next build.

Not chosen: 2 bounds one step and not their sum. 3 lets a model decide when to stop spending.

### Consequences

- Good: what a job may cost at most, before a person is asked, is known when it starts.
- Good: a failed check that no build can mend costs no build.
- Bad: a killed run may count for more than it used. A person can allow more.
- Bad: the cost of a run that broke off is a guess from its calls, so the limit of money is not exact for it.
- The count of corrections begins again with new tests, after a review and when a person resumes; the other limits hold.
- Bad: the time is that of the clock, so a computer that slept during a run uses it up.
- Bad: checks whose output differs every time are never "the same"; three corrections still end them.
- A check before the merge is asked for each time with its own plan. It counts, but the job's limits do not refuse it.

### Confirmation

`job-usage.test.ts`, `run-guard.test.ts`, `orchestrator-limits.test.ts` and `transitions.test.ts` in the spine; `test_transitions_match_the_spines_events` in the hub.
