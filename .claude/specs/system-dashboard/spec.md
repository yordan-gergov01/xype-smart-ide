# Dashboard: system, filters, trends, the way to the job (slice 2.4)

Points 3.4 (1 to 2) and 3.4s (1 to 20). Builds on slice 2.3 (`.claude/specs/agent-dashboard/spec.md`), ADR-0064.

## 1. Filters

By project, agent, model, stage and outcome on Evaluation, and by project on System, kept in the address, so a view in the browser can be sent to a colleague.

- Project and outcome (merged, rejected) choose jobs.
- Agent, model and stage choose runs; a job stays when it has such a run. Numbers about whole jobs are then about those jobs, and the page says so.
- The lists hold only what the team's data has.

## 2. From a number to its jobs

Every number about the whole jobs of the period is a link to the jobs behind it: those that count as `hits` and those that do not. From there to one job: its history from the hub, what each run used, its issue and its pull request, where the evidence record is. Specs, reviews and logs stay on the machine of the person who ran it; the page says where.

## 3. Trends and comparison

- Each share for the period and for the same number of days before it, side by side, without an arrow or a colour for better or worse. With fewer than 5 cases on either side the page says that they are too few to compare.
- The shares of the first tries, stops and cost per merged job by week.

## 4. System

| Point | Number |
|---|---|
| Slow stages | time worked and time waited per stage, all jobs in the period, open ones too |
| Queue | open jobs that wait for a person, and since when |
| Failed connections, Docker, locks | troubles by kind |
| Installs | installs in the box that failed, of all; median time |
| Limits | jobs that reached their limits; runs out of turns, money, time or memory |
| Provider | requests Claude Code had to repeat, by reason, of the runs that tell |

Tool calls, tokens, memory and processor time stand with the agents on Evaluation, and so do the versions of each agent (model and digest of the instructions).

## 5. Where a poor result may come from

Signs counted by code, never a verdict. One job can show several.

| Origin | Signs |
|---|---|
| Agent | a failed run, repeated itself, refused answers, used up what it was given, failed checks |
| Unclear specification | intake asked for information, a person sent the spec back, the builder refused the tests |
| Reviewers | a finding another agent rejected |
| Missing tests | a review found the tests weak |
| Infrastructure | a trouble was recorded, an install failed, no memory left |
| Factory policy | the job's limit was reached |
| Project architecture, insufficient context | no sign yet: said so on the page; slices 5.6 and 7.3 |

## 6. Definitions

A test goes through every number the pages show and fails when one has no definition and no source in `docs/interfaces.md`.

## 7. From the review of 2.3

One deadline for a whole report; when it passes, the hub answers 503 and frees the slot, and the database ends the statement by itself.

## Acceptance

1. From a weak number to its job by clicks, in the browser and in the IDE.
2. The numbers with each filter match the jobs counted by hand, in memory and in Postgres.
3. No number without a definition and a source.
4. A comparison of too few cases says so.
