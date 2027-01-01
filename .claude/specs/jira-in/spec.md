# Jira in

Slice 3.2 of the [roadmap](../roadmap/slices.md): 3.7 (1, 2, 8 to 11). Decision: [ADR-0066](../../../docs/adr/0066-jira-cloud.md). For people: [the runbook](../../../docs/runbooks/jira.md).

| Point | How |
|---|---|
| GitHub Issues stay (3.7-1) | both work in one project: `create 74` and `create ABC-12` |
| Tickets come in (3.7-2) | `tickets`, `create ABC-12`; in the IDE *New Job from Issue* lists what waits |
| Priority and labels (3.7-8) | the list is in Jira's order of priority; both stand in the quoted block of `issue.md`; the label `factory` lets a ticket in |
| Mapping (3.7-9) | `jira` in `.factory/config.json`: one site and one project per repository. Several repositories can name the same project |
| Sign-in and rights (3.7-10) | everyone's own account and token, read-only; what the account cannot see, the factory cannot |
| Finished tickets | they stay open in Jira until somebody closes them (3.3), so the list reads up to 500 and leaves out what has a job |
| Duplicates (3.7-11) | Jira's own link, and the title of an open job |

## Acceptance criteria

1. A person signs in with any Atlassian account; the token is in no file, output, log or event.
2. One sign-in serves all their projects at the site. A changed site in the settings gets none.
3. A job starts only after a yes to the text, and works from that text whatever happens to the ticket.
4. A ticket that is closed, without the label, too long, moved, linked as a duplicate or of another project is refused before the question.
5. A job of `ISSUE-7` and one of GitHub's issue 7 never meet: folder, branch, hub.
6. Jobs from before this slice are read as they are.
7. An error of Jira is said in words with a next step, and repeats nothing Jira answered.

## Not in this slice

Anything written to Jira, webhooks, retries, attachments and comments (3.3); a source that does not answer noted for the evaluation (3.3); similar but not equal tickets (3.4); Jira Server and Data Center; more than one Jira project per repository.
