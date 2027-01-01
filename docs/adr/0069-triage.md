# 0069 — The triage: a first look at every report, and nothing happens by itself

- Status: Proposed
- Date: 2027-01-01
- Deciders: project owner
- Brief reference: §1.2, §2.8, §3.11, §5.1, §5.2, §6
- Changes: ADR-0059 (the settings of the TypeScript code stand in three files of one package), ADR-0066 (a second use of the sign-in to read Jira)

## Context and problem statement

Only issues with the label `factory` enter the factory, and somebody has to decide which get it. That means reading every report: is it real, was it reported before, is it urgent, does it touch security? An agent can prepare this (slice 3.4). But these are the texts the trust boundary keeps out: on a public repository anyone can write one, and can write it for the agent.

## Considered options

What the agent may do:

1. **Read, and fill in a form that code checks. The result is a list for a person.**
2. Also set labels, close duplicates, or start jobs.

What it reads of the project:

1. **A copy of the last commit.**
2. Only the names of files and the documentation.
3. The person's own folder.

Who decides on security:

1. **The agent or fixed words of the report, whichever says yes.**
2. The agent alone.

## Decision outcome

Chosen: **1**, **1** and **1**. Spec: [Triage](../../.claude/specs/triage/spec.md).

- **Nothing follows from it.** No label, comment, ticket or job. A report that fools the agent reaches a wrong line in a list, next to a link to the original.
- **Every source the same.** `ReportSource` tells what is open and not in the factory, with the time of its last change and whether its list was cut, and reads one. GitHub, Jira and the texts people add are three; Sentry and Slack come in the same way. A source that does not answer stops none of the others.
- **A closed form.** One entry per report; fixed words for kind, fault and verdict; files and folders that exist in the commit; duplicates only of a known original; texts of one line and limited length. Anything else is refused once and then ends the look.
- **Nothing disappears.** A duplicate and a report that looks wrong stay in the list with the reason. *Doubtful* needs a question for the person. What was said of a report that has changed stays, marked as such, until there is a new answer. A report leaves only when its source says it is closed or let in; where a source's list was cut, the missing ones are asked about one by one, 20 a look. A duplicate whose original left or changed is looked at again.
- **One report cannot stop the others.** One that is not handed over takes no place in a look and stands in the list for the person. Every report keeps the place it had when it was first seen, and the sources take turns, so more reports push nobody back. After a look without an answer its reports go to the end, in groups of half the size; one that gives no answer twice alone is left to the person, and is never again looked at together with others unless it was answered.
- **Security is only raised.** Words such as *password*, *bypass* or *XSS* in a report mark it even when the agent does not, also behind invisible characters, and a mark stays when the report is changed. Too many marks cost a glance.
- **Least privilege.** The agent has the read tools and its one file, in a copy without git, job files, environment files or uncommitted work, which is deleted afterwards. All reading at GitHub and Jira is done before it starts. A report with a known sign-in shape is not handed over; the person is told where it stands.
- **Paid once.** A report is read again only when its source says it was changed. One look takes at most 15 reports, 60 turns and $2 unless the project sets other limits; a project without the block `triage` needs none.
- **On this computer only.** The list stands under `~/.xype/triage/`. It goes neither into the repository, which may be public, nor to the hub.

Not chosen: letting it act (option 2) would hand a stranger's text a say in what the factory builds. File names alone cannot tell whether a fault is possible. The person's folder holds job files, notes and perhaps secrets.

### Consequences

- Good: the next agents, refinement and prioritizer, start from one form instead of from raw text.
- Bad: reports of one look are read by one run, so one of them could colour what the agent says of another. Separate runs would cost many times as much and find no duplicates.
- Bad: the words for security are English and Bulgarian only.
- Bad: of a source's open reports only the 100 changed last are looked at, so with more of them a closed one can stay in the list for some looks, and one that was deleted at its source stays.
- Bad: whoever can comment on a report can make the next look read it again; each look still needs a yes and has its caps.
- Bad: when a run ends with an error after it did work, its reports are taken for the reason. A plan used up in the middle counts against them too; they stay in the list.
- Bad: comments on GitHub are not read.
- Bad: the list is each person's own; two people of a team pay twice.
- Bad: as for `explore` and `retro`, nothing keeps another command from reading a sign-in while this agent, which can only read its copy, works.

### Confirmation

`triage-docs.test.ts`: the refusals and the words for security. `triage.test.ts`: the samples with known answers, changed, closed, withheld and spoiling reports, a cut list, an agent that was talked out of a mark, what the agent can read, limits, offline sources, Jira read-only. `reports-view.test.ts`: the view in the built extension. These use a fake agent: they prove the checks, not how well the real one judges. Not run: a real `claude`, a real Jira.
