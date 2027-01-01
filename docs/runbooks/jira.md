# Jira: start jobs from tickets, and keep the tickets up to date

For Jira Cloud (`https://<name>.atlassian.net`). Everyone signs in with their own account, a private or a work one; the factory sees what that account sees. It writes only if you agree.

## Before

- The project is set up for the factory.
- Your company allows you to use an API token for its Jira. If its admins have turned them off, Atlassian's page says so or Jira refuses the token.

## Connect

1. In the Factory view, *Setup*, click **Jira** (or run `connect-jira`).
2. *Open Atlassian's Page* and sign in there as you always do. Choose *Create API token with scopes*, a day it ends, the app Jira, and the scope `read:jira-work`. Add `write:jira-work` if the factory may also write to tickets. Copy the token.
3. Back in the IDE, type the address of your Jira, the key of the project (the ABC of ABC-12), your e-mail address and the token.
4. Say whether the factory may write to tickets of this project in your name. Everyone who sees a ticket then sees its comment and the evidence. The first who says yes also picks a status for three moments: work started, the pull request waits, the job is done. Leave one empty and the ticket is not moved then.
5. Commit `.factory/config.json`. It names the address, the project and the statuses, not you. In a public repository everyone can see them.

Next time, or in another project at the same address, your sign-in is there already. Each colleague does steps 1 to 4 once. To change your answer or the statuses, connect again and keep the sign-in.

## Start a job

1. In Jira, give the ticket the label `factory`.
2. In the Factory view, *New Job from Issue*: the tickets that wait, the most important first, out of the first 500. Pick one, or type a key.
3. Read the text. Anyone who can edit the ticket may have written it, and agents will work from it. What they make of it, the approved spec too, goes into the pull request: do not start a job from a confidential ticket in a public repository. *Start Job* starts from exactly that text; later edits in Jira do not reach the job.

On the command line: `tickets`, then `create ABC-12`. The job is `jira-abc-12`.

`watch` starts nothing from Jira, since nobody would read the text. Comments are part of the text, the newest that fit; those that only some people may see are left out. Of attached files only the names are told.

## What the ticket shows

After each command that moved the job: its status, one comment that is kept up to date, a link to the pull request, and `evidence.md` as a file. Between two stops of a job nothing changes there.

- A ticket that a person has moved is not moved any more. To let the factory go on, put it back to the status the factory gave it last.
- A ticket that was moved to another project gets no more news.
- Only jobs started on this computer are followed.
- When somebody changes, comments or closes the ticket, the next command about the job tells you. The job keeps the text you read.
- Without a connection the job goes on, and the next command, or *XYPE Factory: Bring Jira Tickets Up to Date* (`jira-sync`), does the rest.
- In service projects (Jira Service Management) nothing is written, since customers might see it.

## Hear of changes sooner (an admin, optional)

With a [hub](hub-events.md) on a public https address, Jira can tell it that a ticket changed. Then any command that changes a job tells you, not only one about that job. The hub keeps the ticket's key and one word, nothing else. Not tried with a real Jira yet.

1. Make the webhook at the hub. It prints a path and a secret, once:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env exec backend python -m backend.admin_cli create-webhook --team "Web"
```

2. In Jira, as an administrator: *Settings*, *System*, *WebHooks*, *Create a WebHook*. The URL is the hub's address with that path; type the secret too.
3. Name the tickets it is for, so that the hub hears of no others: `project = ABC AND labels = factory`.
4. Choose issue *created*, *updated*, *deleted* and comment *created*, *updated*, *deleted*. Leave *Exclude body* off.

To stop, delete it in Jira and run `disable-webhook <webhook_id>`. For a new secret, make a new webhook the same way.

Everything works without it, and when a webhook gets lost: a command about the job, and `jira-sync`, read the ticket themselves.

## When it does not work

| You see | Do |
|---|---|
| `refused the sign-in: the token may have expired` | Make a new token and connect again |
| `has no such project or ticket, or this account may not see it` | Compare the key; ask for access in Jira |
| `there is no Jira Cloud at this address` | Compare the address. A company's own server is not supported |
| `This token has no scopes` | Make one with the scope `read:jira-work`, or say yes if your company allows only such tokens |
| `asks to wait` | Try again in a few minutes |
| `cannot be reached` | Your connection, or a proxy: the factory does not use one |
| `does not let this account or token write here` | Make a token with the scope `write:jira-work` too, or ask for the right in Jira; then `jira-sync` |
| `not the ones you agreed to` | A colleague changed the statuses: connect again and look at them |
| `it has another key now` | The ticket was moved in Jira; the job goes on without it |
| `a person moved it` | Nothing, or put the ticket back to the status the factory gave it |
| `no way there from here without a form` | Move the ticket by hand, or pick another status with `connect-jira` |
| `too many comments to look through` | The factory writes no comment there, so as not to write two |
| `has no factory label` | Add the label in Jira |
| `is marked as a duplicate of …` | Work on that one, or remove the link in Jira |
| `came back as another issue` | The ticket was moved: use its new key |

## Remove

*XYPE Factory: Delete Sign-In to Jira* (`disconnect-jira`) deletes it from this machine, with your yes to writing, for all your projects at that address. What stands in tickets stays. Revoke the token on [Atlassian's page](https://id.atlassian.com/manage-profile/security/api-tokens) too.
