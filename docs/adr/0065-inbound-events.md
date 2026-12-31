# 0065 — One contract for every source of work: an event points, the spine reads

- Status: Proposed
- Date: 2026-12-31
- Deciders: project owner
- Brief reference: §1.2, §3.11, §5.1, §5.2, §6
- Changes: ADR-0042 (its amendment on the intake from GitHub: the seam is now one for all sources)

## Context and problem statement

Work comes from GitHub issues now, from Jira next (slices 3.2 and 3.3), later from Slack, Sentry and monitoring (7.1), and three new agents will read it (3.4 to 3.6). The seam for issues had GitHub's shape: issue numbers, a label in every question, write access to a repository. Two more limits hold: webhooks can only reach the hub, which must not see a title or a text (ADR-0045), and a text from outside must not start work by itself.

## Considered options

1. **An event only points to something; the spine reads the report from the source itself.**
2. An event carries the whole report.
3. An interface for each kind of source, and an agent for each.

## Decision outcome

Chosen option: **1**. Spec: [inbound events](../../.claude/specs/inbound-events/spec.md).

- **`InboundEvent`** is a source and a ref (`github` and `74`), nothing else. It is metadata, so a webhook can travel through the hub in this form.
- **`InboundReport`** is what the source says about a ref when the spine asks: title, body, link, open or not, labels, author. It never reaches the hub; agents get its text through the person's own Claude Code.
- **`InboundSource`** is what every adapter does: tell what waits, read a report, say whether an author may start work. `IssueSource` adds labels, which only a tracker has.
- **Two events are about the same thing when source and ref are the same.** The spine checks the form of each and takes each once.
- **One rule lets work in, for all sources** (`admitIssue`): open, the label `factory`, within size, an https link, an author who may start work. A report carries no field for trust; the rule asks the adapter. The answer covers everyone who can change the report, not only its author: where others can edit a ticket, the author alone proves nothing. A source that cannot vouch for this answers no, so Slack, Sentry and monitoring can lead to a proposal for a person and never straight to a job.
- **Sources and agents do not know each other.** Only the composition root builds an adapter, and an adapter may import only the contract and its own tools; ESLint refuses the rest. The rule goes by the name of the file, so an adapter's file ends in `-source.ts`.
- **Jobs stay as they are for now.** One function turns a ref into a job, for GitHub only. In 3.2 a job gets its source and ref, and files of today's jobs must stay readable; `issue-<n>` stays the id of a job from GitHub.

Left for the slice that needs it: priority, mapping and duplicates (3.2), noting a source that does not answer as a trouble (3.2, open since ADR-0064), an id per delivery and a durable list of what was handled (3.3).

Not chosen: 2 would bring texts to the hub, or need a second contract for webhooks, and a text could change between the check and its use. 3 ties every new source to every agent.

### Consequences

- Good: a new source is one adapter that passes the shared tests; a tracker, which vouches for its authors, passes a second set.
- Good: nothing changes for GitHub issues.
- Bad: one more question to the source per event, and a source that is offline cannot be worked on from the event alone.
- Bad: a source that tells of one malformed ref fails as a whole; `watch` says so, tries again and gives up. Better loud than a ticket that is never seen.
- Bad: an alert whose details its source deletes soon is lost if the spine asks too late.

### Confirmation

`testing/inbound-source-contract.ts` runs for GitHub and for the in-memory source with two shapes of refs (`74`, `ABC-12`); `inbound.test.ts` (form, repeats, another source's name); `cli-run.test.ts` (another source makes no job, not even with the number of an issue); `no-restricted-imports` in `eslint.config.js`.
