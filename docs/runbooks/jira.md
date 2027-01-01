# Start jobs from Jira (slice 3.2)

For Jira Cloud (`https://<name>.atlassian.net`). Everyone signs in with their own account, a private or a work one; the factory sees what that account sees and only reads.

## Before

- The project is set up for the factory.
- Your company allows you to use an API token for its Jira. If its admins have turned them off, Atlassian's page says so or Jira refuses the token.

## Connect

1. In the Factory view, *Setup*, click **Jira** (or run `connect-jira`).
2. *Open Atlassian's Page* and sign in there as you always do. Choose *Create API token with scopes*, a day it ends, the app Jira, and only the scope `read:jira-work`. Copy the token.
3. Back in the IDE, type the address of your Jira, the key of the project (the ABC of ABC-12), your e-mail address and the token.
4. Commit `.factory/config.json`. It names the address and the project, not you. In a public repository everyone can see them.

Next time, or in another project at the same address, your sign-in is there already. Each colleague does steps 1 to 3 once.

## Start a job

1. In Jira, give the ticket the label `factory`.
2. In the Factory view, *New Job from Issue*: the tickets that wait, the most important first, out of the first 500. Pick one, or type a key.
3. Read the text. Anyone who can edit the ticket may have written it, and agents will work from it. What they make of it, the approved spec too, goes into the pull request: do not start a job from a confidential ticket in a public repository. *Start Job* starts from exactly that text; later edits in Jira do not reach the job.

On the command line: `tickets`, then `create ABC-12`. The job is `jira-abc-12`.

`watch` starts nothing from Jira, since nobody would read the text. Comments and attachments are not read, and nothing is written to Jira yet.

## When it does not work

| You see | Do |
|---|---|
| `refused the sign-in: the token may have expired` | Make a new token and connect again |
| `has no such project or ticket, or this account may not see it` | Compare the key; ask for access in Jira |
| `there is no Jira Cloud at this address` | Compare the address. A company's own server is not supported |
| `This token has no scopes` | Make one with the scope `read:jira-work`, or say yes if your company allows only such tokens |
| `asks to wait` | Try again in a few minutes |
| `cannot be reached` | Your connection, or a proxy: the factory does not use one |
| `has no factory label` | Add the label in Jira |
| `is marked as a duplicate of …` | Work on that one, or remove the link in Jira |
| `came back as another issue` | The ticket was moved: use its new key |

## Remove

*XYPE Factory: Delete Sign-In to Jira* (`disconnect-jira`) deletes it from this machine, for all your projects at that address. Revoke the token on [Atlassian's page](https://id.atlassian.com/manage-profile/security/api-tokens) too.
