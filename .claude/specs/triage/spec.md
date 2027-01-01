# Triage

Slice 3.4 of the [roadmap](../roadmap/slices.md): 5 (1 to 2) and 5.1 (1, 4 to 5, 8 to 17). Decision: [ADR-0069](../../../docs/adr/0069-triage.md). Status: approved 2027-01-01, in progress.

## What a person does

1. *Sort New Reports* (`triage`). They see how many wait and where, and the most it may cost, and say yes.
2. The *Reports* view (`reports`) shows the list: security first, then what needs them, then the rest; what repeats another last.
3. *Add a Report from the Clipboard* (`report`) takes in what somebody told them.

## Points

| Point | How |
|---|---|
| People's reports (5.1-1), GitHub (5.1-4), Jira (5.1-5) | `ReportSource`: open, without the label `factory`, without a job. Sentry, Slack and monitoring (5.1-2, 3, 6, 7) become further sources in stage 7. What the explorer proposed on GitHub is a report like any other; the retro's proposals are about the factory and left out |
| One form (5.1-8, 16) | `SortedReport`: title, kind, problem, verdict, why, areas, security, duplicate, questions |
| Duplicates (5.1-9) | Within a look, against earlier sorted reports and against jobs; always to an original that stands for itself |
| Kinds of faults (5.1-10) | crash, wrong result, data, access, slow, display, other |
| Real or not (5.1-11) | real, doubtful, not real, each with a reason from the code |
| Context (5.1-12) | The last commit, the project's documentation, its jobs. Logs of production come with Sentry (7.2) |
| Affected parts (5.1-13) | Files and folders that exist. Several projects at once come with 6.2 |
| Security (5.1-14) | The agent's word or words of the report itself, whichever says yes |
| Uncertainty (5.1-15) | `doubtful` needs a question for the person |
| No running, no changing (5.1-17) | Read tools on a copy of the last commit; no command, web, tracker or sign-in |

## Acceptance criteria

1. Nothing is spent before a yes that names the caps; without a new report nothing is asked.
2. Every report given to the agent has exactly one entry, about files, reports and jobs that exist; any other answer is refused.
3. Two reports cannot hide each other as duplicates, and none disappears from the list because of what the agent said.
4. A report that talks the agent out of a mark for security is marked by its own words.
5. A report is paid for once, and again only after it, or the report it repeats, was changed or left, or after a look without an answer. Until the new answer the old one stays, marked as changed. One that was closed or let in leaves the list; one whose source does not answer, or whose list was cut, stays until it was asked about.
6. The agent sees neither git, nor job files, nor environment files, nor uncommitted files. XYPE deletes the copy it read afterwards; Claude Code keeps its own transcripts.
7. A text with a known sign-in shape does not reach the agent; the report stands in the list for the person.
8. No report, whatever its author writes, keeps the others from being sorted or takes a mark for security off.
9. No ticket, label or job is changed.

## Not in this slice

Reproducing and writing tickets (3.5), the order of work (3.6), and how well the real model judges: [the samples](../../../packages/factory-spine/src/testing/triage-samples.ts) have known answers for a run by hand, and 5.5 measures it.
