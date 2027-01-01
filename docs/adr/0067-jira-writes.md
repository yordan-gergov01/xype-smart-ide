# 0067 — Jira: the ticket follows its job, in a person's name and only with their yes

- Status: Proposed; a hint when a ticket changed added by [ADR-0068](0068-tracker-webhooks.md)
- Date: 2027-01-01
- Deciders: project owner
- Brief reference: §2.8, §3.11, §5.1, §5.2, §6
- Changes: ADR-0066 (the factory only read; comments were not read)

## Context and problem statement

Whoever works from Jira wants to see there what becomes of a ticket: its status, the pull request, the evidence (slice 3.3). Writing is another matter than reading. It happens under a person's name, others see it and get mail about it, it cannot be taken back quietly, and a lost answer must not lead to a second comment. Jira's own ways differ per project: each has its own statuses and its own allowed moves.

## Considered options

What is sent:

1. **The difference between what a ticket should show and what it shows, worked out anew each time.**
2. A queue of events, sent one after the other, as for the hub.

When:

1. **After a command has ended, when a job has stopped.**
2. During a run, at each stage.

Which status:

1. **Statuses a person picked once for the project, for three moments.**
2. The first status of Jira's own three kinds (to do, in progress, done).

## Decision outcome

Chosen: **1**, **1** and **1**. Spec: [Jira out](../../.claude/specs/jira-out/spec.md).

- **A yes of their own.** `connect-jira` asks each person, for each project, whether the factory may write in their name, and says who sees it. The yes names the three statuses: when the shared settings change, no ticket is moved until the person has looked at them. The answer stands beside their sign-in, never in the shared settings. Without a yes nothing is written. A token needs the scope `write:jira-work` too.
- **What a ticket gets.** A status, one comment kept up to date, a link to the pull request, and `evidence.md` as a file. The comment holds fixed words, numbers and links only. The file is the text of the pull request; agents wrote parts of it.
- **Nothing twice.** Before every attempt, a retry included, the adapter looks for what it is about to write. A random mark, saved before the first write, stands in the comment, in the name of the file and in the `globalId` of the link, which Jira itself keeps once. The comment is known by its id from then on; a comment that only quotes the mark is never changed. The status it is about to give is saved first, so a lost answer does not look like a person's move. Several repositories can have a job about one ticket; each has its own mark.
- **A person's move wins.** A ticket is moved only while it has the status the factory gave it last, or while nobody has begun on it and the factory never moved it. One that already has the wanted status counts as moved by the factory. A move that needs a form is not made.
- **Only its own ticket.** Jira answers for a ticket under its old key wherever it was moved, to a project of customers perhaps. Before each write its key is compared; one with another key is left alone. So is the ticket of a job from another site, and of a job no person started on this machine: a job's folder can come with somebody's repository. The link must lead to a pull request of this very repository.
- **Not its own echo.** The factory's comments and files are left out of what agents read and of the comparison that tells a person that a ticket changed.
- **Comments of people** are part of what a person reads before the yes and of what agents get, the newest that fit, without names. One that only some may see, or that is a note among the agents of a service project, is left out, since the spec becomes public. Of attached files only the names are told.
- **The job never waits.** The job is on disk before Jira is asked. An error is one line; what is missing is done by the next command or by `jira-sync`. Busy answers are tried again, as late as Jira asks, within a limit.
- **The token stays away from agents**: before every use of it, nothing runs, steps and trials that were cut off are compared, and nothing they changed waits for a person. This holds for `tickets` too.
- **No customers.** Only projects of the kinds `software` and `business` are written to. Whether customers of a service project would see a comment or a file made through this interface is not settled by Atlassian's documentation.

Not chosen: a queue (option 2) would send old news after a cut and could not tell whether a lost answer had arrived. Writing during a run would hold the token in the process that runs agents. Jira's three kinds are not enough: *in progress* and *in review* are of the same kind.

### Consequences

- Good: a cut at any point is mended by the same work again.
- Good: a job that waits for a person says so where the team looks.
- Bad: the ticket moves only when the job stops, not at each stage.
- Bad: a comment that is changed sends no news; whoever wants them watches the status.
- Bad: when somebody else's job takes over, its comment is a second one: each machine has its own mark.
- Bad: who deletes `~/.xype/jira`, or goes on with a job on another machine, has no more news of that job in Jira. Jobs started before this slice have none either.
- Bad: `tickets` does not work while a job runs.
- Bad: the look before the token is used holds nothing: a job started in another window within the next seconds runs beside it, and `explore` and `retro`, whose agents only read, are not looked for.
- Bad: one refused step (linking turned off, no right to attach) is told and not tried again until the job moves or `jira-sync` runs.

### Confirmation

`ticket-follower.test.ts` (each write done with its answer lost, a program ended at each write, moves of people, two repositories, 150 and 1001 comments, a token that only reads, a service project, a ticket moved elsewhere), `cli-tickets.test.ts` (the questions, a job from start to cancel, offline, a running and a held job, a job nobody started here, changed statuses), `jira-ticket-source.test.ts`. Not tried: a real Jira. The shapes are those of Atlassian's REST API 2 documentation of 2027-01-01.
