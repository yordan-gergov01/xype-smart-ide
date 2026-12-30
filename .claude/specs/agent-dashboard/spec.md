# Dashboard: agents, quality, reviews (slice 2.3)

Reads what slice 2.2 records. Decision: ADR-0064, amended here. Filters, trends, the way from a number to its job and system metrics are slice 2.4.

## Two things the hub does not know yet

| New event | Fields | Sent when |
|---|---|---|
| `findings.settled` | `lens`, `review_round`, `blockers`, `majors`, `minors`, `refuted` | once a lens in a round has its outcome: after the refuter, or at once when nothing blocks. Not sent when the refuter fails: unknown, not 0 |
| `answer.checked` | `stage`, `agent`, `accepted` | each time the spine checks the form of an agent's document |

Counts only. `review-tally.ts` and the event count with the same function.

## What is counted

Jobs: those that ended in the window (merged, or rejected). A job counts whole, with everything that happened before the window. Runs, checks and findings are those of these jobs. "First time" is the transition with the lowest `seq` that leaves the stage. Same meanings as `scores.ts`.

Every share is shown as `hits of n`; without n nothing is shown. There is no total score.

| Point | Number | Definition |
|---|---|---|
| 3.4a-1 | Right the first time | spec approved, checks passed, review passed at the first try, each on its own |
| 3.4a-2 | Rework | builds after the first, per job; share of jobs with any |
| 3.4a-3 | Escalation | jobs that stopped until a person stepped in, the approval and the merge aside |
| 3.4a-4, 5 | Turns and time | medians per run by agent, and per merged job |
| 3.4a-6 | Cost per merged job | median, plus what rejected jobs cost |
| 3.4a-7 | Review rejection | reviews with the verdict `changes`, by lens |
| 3.4a-8 | Gate failure | runs of the checks that failed or ran out of time, of all; none from before slice 2.2 |
| 3.4a-9 | Escaped defects | merged jobs whose check after the merge failed, of those that were checked; shown as "not proven", because an agent wrote the check |
| 3.4a-10 | No progress | runs stopped for repeating a call, of runs with tool counts: older spines did not tell |
| 3.4a-11 | Complete answers | documents accepted at a check, of those checked, by agent |
| 3.4q-1 | Checks passed and failed | every run of the checks, first and later |
| 3.4q-5 | Security findings | blockers, majors, minors, refuted, of the security lens |
| 3.4r-1 to 5 | Findings by lens and severity, standing and refuted | "refuted" is the judgement of another agent and is labelled so |

## Not measured, and said so on the page

Coverage, mutation results, static analysis and architecture violations: the project's checks are one program with one exit code. Regressions, defects reported after the merge, reopened tickets, recurring architecture problems. Coverage, mutation, static analysis and regressions move to slice 5.5, architecture to 5.6; what people report after the merge stays in 7.5.

## Acceptance

1. One fixture with numbers counted by hand passes against the fake and Postgres. It holds a retry, a cancelled job, a run from before 2.2, a job across the edge of the window and events out of order.
2. The view works in the browser and through the relay in the IDE.
3. A number without data says so and is never 0.
4. No name of a file and no text of a finding in an event.
