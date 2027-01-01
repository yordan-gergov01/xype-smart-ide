# Jira out

Slice 3.3 of the [roadmap](../roadmap/slices.md): 3.7 (3 to 7, 12). Builds on [Jira in](../jira-in/spec.md) and [ADR-0066](../../../docs/adr/0066-jira-cloud.md). Status: approved 2027-01-01, in progress.

Two pull requests: **A** (merged, PR 91) writes to Jira from the person's machine, **B** takes Jira's webhooks into the hub. Each gets its ADR.

## A: what a ticket shows of its job

| Point | How |
|---|---|
| Synchronization (3.7-3) | After a command that moved a job, the spine compares what the ticket should show with what it shows, and sends only the difference. It also reads the ticket again: when its text changed or somebody closed it since the person read it, it says so, and the job keeps the text that was read |
| States (3.7-4) | Three moments: *work started*, *pull request waits*, *finished*. `connect-jira` lists the project's own statuses and the person picks one for each, or none. Kept in `.factory/config.json` |
| Comments and evidence (3.7-5) | One comment per job, kept up to date: stage, risk band, checks, review rounds, pull request. Fixed words, numbers and the link; no text of an agent |
| Comments of people | Shown with the ticket before the person says yes, and part of the text agents get. Whole comments up to the size limit, the newest first; how many were left out is said |
| Attachments (3.7-6) | `evidence.md`, the text of the pull request, attached once per published commit. Names of the ticket's own attachments stand in `issue.md`; their content is not read (3.5) |
| Links (3.7-7) | A link of the ticket to the pull request, with a `globalId`, so Jira itself replaces it |
| Retries (3.7-12) | 429 and 5xx: wait as Jira asks, a few times within a limit; then it stays undone, and the next command or `jira-sync` goes on |

### Rules

1. **Nothing twice.** Before every attempt to write, a retry and one after a time limit included, what is to be written is looked for. One lock per ticket keeps two commands apart.
2. **A job's own mark.** Several repositories can share a Jira project, so the name `jira-abc-12` is not enough. The mark is a random word made when the job starts; it stands in the comment, the attachment's name and the link's `globalId`.
3. **A person's move wins.** The factory keeps the status it set last. It moves a ticket only if the ticket still has that status, or if it never moved it and the ticket is in the category "to do". A ticket that already has the wanted status counts as moved by the factory. Anything else is left and said.
4. **Not its own echo.** The factory's comment and its own moves count neither as a change of the ticket nor as text for agents.
5. **Everyone decides for themselves.** Writing is off until this person said yes in `connect-jira`. The yes is kept with their sign-in on their machine, never in the shared settings. It needs a token with `write:jira-work` too. Writing happens under the person's own name, and everyone who sees the ticket sees the comment and the evidence: the question says both.
6. **No customers.** In a service project (Jira Service Management) nothing is written: Atlassian's documentation does not settle whether customers would see it.
7. **The job never waits.** An error of Jira changes no job and no exit code; it is one line of text. A refused write says "this account or token may not write here", not that the token expired.
8. **The token is read only after the run has ended** and nothing held back is found, as for reading now. So the ticket follows at the places where a job stops: created, spec to approve, pull request, merged, needs a person, cancelled.

9. **Only its own ticket.** Nothing is written once the ticket has another key, for a job from another site, or for one no person started on this machine.

What the factory remembers (mark, last status, what was shown) stands under `~/.xype`, not in the job's folder, where a new file would look like tampering.

Also here: drafts of `retro` leave out the address of the Jira site, as pull requests do.

## B: what Jira tells the hub

| Point | How |
|---|---|
| Webhook (3.7-12) | `POST /api/v1/webhooks/jira/{hook}`; signature over the raw body, compared in constant time; size and rate limits; unknown hook and wrong signature get the same answer |
| What is kept, for 30 days | a digest of the delivery id, source, key, kind (changed, closed, deleted), time. Never a title, text, person or site |
| Why not a webhook without a body | the key would then stand only in the address, which the signature does not cover; so the body is taken, checked and dropped |
| Repeated delivery | the delivery id is unique per hook: answered 200, stored once |
| Secret | derived from the hub's own secret and the hook's id, shown once by the admin command, stored nowhere |
| Use | a hint to look now, which only ever adds a look. No look is left out for want of a hint: a webhook can be lost, be longer than the hub takes, or not be set up at all, and the hub cannot tell. (Planned was to look less often; silence does not allow that.) |
| A source that does not answer | a new word `tracker` among the troubles: hub, migration, dashboard and spine |

Jira reaches only a public https address, so B is tested with signed requests and works for real once the hub is hosted (6.5).

## Acceptance criteria

1. Cut after any single request, or with the answer lost after Jira did the work, and run again: one comment, one attachment, one link, the right status. The fake Jira can do the work and lose the answer.
2. A ticket a person moved is not moved back; one whose first update was missed still gets the later ones.
3. Two repositories with a job from the same ticket each have their own comment and link.
4. Without a yes to writing, or with a token that only reads, nothing is written and the job goes on.
5. A status that has no transition from here, or one that needs fields, is said in words and changes nothing else.
6. No text of an agent stands in a comment.
7. The factory's own comment and moves are not told as changes.
8. The same webhook ten times, or at the same time, is stored once; a changed byte is refused.
9. The hub holds nothing of a ticket but its key.
10. GitHub jobs behave as before.

## Not in this slice

Creating tickets (3.5); content of attachments (3.5); several Jira projects per repository; a browser sign-in; writing in service projects.
