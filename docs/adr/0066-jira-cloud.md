# 0066 — Jira Cloud: everyone's own sign-in, and a person reads before a job starts

- Status: Proposed; writing added by [ADR-0067](0067-jira-writes.md)
- Date: 2026-12-31
- Deciders: project owner
- Brief reference: §1.2, §2.8, §3.11, §5.1, §5.2, §6
- Changes: ADR-0042 (who may bring text in), ADR-0045 (what the hub keeps of an issue), ADR-0056 (a second use of the store for sign-ins), ADR-0065 (jobs from a second source)

## Context and problem statement

Jobs should start from Jira tickets as they do from GitHub issues, for anyone, with a private or a work account (slice 3.2). Two things differ from GitHub. There is no `gh` that already holds a sign-in. And Jira tells an ordinary member nothing about the rights of others, so the rule "the author can write to the repository" has no counterpart: anyone who can edit the ticket may have written its text.

## Considered options

Sign-in:

1. **An API token the person makes on Atlassian's page.**
2. OAuth in the browser (3LO).

Who may start work from a ticket:

1. **Nobody but a person who has just read it.**
2. Everyone in the Jira project, once a person has said so for the project.
3. The authors Jira names, as on GitHub.

## Decision outcome

Chosen: **1** and **1**. Spec: [Jira in](../../.claude/specs/jira-in/spec.md).

- **Sign-in.** `connect-jira` asks for the site, the project, the e-mail address and an API token. The person signs in on Atlassian's page as they always do, a company's own sign-in included, and makes the token there. The recommended token has one scope, `read:jira-work`, and so can only read; the adapter also sends nothing but questions. A token without scopes can do all its person can, so it is kept only after a second yes.
- **OAuth is not possible without a server.** Atlassian asks every OAuth app for a client secret, which neither a public repository nor an installed program can keep. A hosted hub could hold it later; then tokens would pass through the hub, which needs a decision of its own.
- **Where the token is.** In the Windows Credential Manager, one entry per site, for all of the person's projects there. It is filed under a digest of the site, so a changed address in the settings finds no token. Only `https://<name>.atlassian.net` is accepted, and no redirect is followed.
- **Where the token goes.** Tokens with scopes work only at `api.atlassian.com/ex/jira/<cloud id>`, those without only at the site. Which one it is cannot be seen, so the project is asked for at both, the first time in each command.
- **What is shared.** `.factory/config.json` names the site and the project (`jira`), never an account. Whoever can read the repository sees both.
- **A person reads.** `create ABC-12` shows the text agents will get and asks. Hidden characters, long gaps and many empty lines are named, and long lines are broken, so nothing stands out of sight. The same text is written to the job; the ticket is not fetched again. In the IDE it is shown beside the question and not written to the output, which is a file. The rest of the rule stays: open, the label `factory`, within size, no duplicate. `watch` starts nothing from Jira.
- **Names.** A job is about a number (GitHub) or a key (Jira). The job of `ABC-12` is `jira-abc-12`: with its own word in front, a Jira project named ISSUE cannot meet GitHub's numbers. Files of earlier jobs stay valid.
- **The hub** keeps the key as it keeps a number: an id, checked by a pattern. It does not get the site, so the dashboard shows the key without a link. The pull request names the key, and the site is taken out of what agents wrote. The rest of the approved spec is in it as always: what agents make of a ticket becomes as public as the repository, and `connect-jira` and the question say so.
- **Order.** Jira sorts by its own priorities; type, priority and labels go into the quoted block, since others write them.
- **The token stays out of the IDE's extension host.** The list of tickets comes from a program of its own, and no command reads the token while an earlier step may have changed the factory's programs.
- **Duplicates.** A ticket Jira links as a duplicate is refused. When an open job has the same title, `watch` skips the issue and `create` says so. Anything less exact is the triage agent's (3.4).

Not chosen: option 2 trusts every present and future member of a project, customers of a service desk included, after one click. Option 3 would claim what Jira does not say.

### Consequences

- Good: the same sign-in works for every project of a person at one site.
- Good: what a stranger writes into a ticket reaches an agent only after a person had it before their eyes. Whether they read it, no code can know.
- Bad: no unattended work from Jira.
- Bad: `watch` can skip a GitHub issue that only shares its title with an open job; it says so, and `create` starts it.
- Bad: a token has to be made by hand and ends after a year at most.
- Bad: a company can forbid API tokens; then only its admin can help.
- Bad: other programs of the same person can read the token, as with the test account.
- Bad: an older hub refuses events with a key; they wait on the machine until it is updated (ADR-0053).
- Bad: Jira Server and Data Center are not supported, nor is a sign-in kept on anything but Windows so far.

### Confirmation

`jira-ticket-source.test.ts` (the shared contract, both kinds of token, where the sign-in goes, errors that repeat nothing), `cli-jira.test.ts` (one sign-in for two projects, a changed site gets none, the text that was read is the text that is used), `job-store-contract.ts`, `evidence.test.ts`; in the hub `test_events_api.py`, `test_models_privacy.py` and the store's contract. Not tried: a real Jira. The shapes are those of Atlassian's REST API 2 documentation of 2026-12-31.
