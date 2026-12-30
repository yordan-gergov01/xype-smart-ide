# 0056 — Checks before the merge, and a test account for them

- Status: Accepted
- Date: 2026-12-25
- Deciders: project owner
- Brief reference: §3.9, §3.10, §5.3, §5.5

## Context and problem statement

ADR-0052 checks merged work. Many projects deploy every pull request to a staging or preview address, so a person could know before the merge whether the acceptance criteria hold. And most criteria of a real project stand behind a sign-in, which ADR-0052 left to a decision of its own.

## Decision drivers

- A result must be about the commit that would be merged. A pass on an older deployment is worse than none.
- Only a person merges; a check informs, it does not decide.
- A password never reaches an agent, a log, a report, the job folder, the hub or GitHub.
- The change under test is not trusted, and it is what the preview runs.

## Considered options

For the check: (1) a command while the job waits for its merge; (2) a new stage between `pr` and `merge`; (3) a workflow in the project's CI.

For the password: (a) the operating system's credential store; (b) typed for every check and kept nowhere; (c) a file; (d) an environment variable.

## Decision outcome

Chosen: **1** and, by the owner on 2026-12-25, **a**.

- **A command, not a stage.** `check-preview <id>` works while the job is at `merge / waiting-human` and moves nothing. A project without a preview keeps its flow, the state machine and the hub do not change, and the check after the merge stays.
- **The address** is `verify.preview.address` in `.factory/config.json`: fixed, or with `{number}` in its host for the pull request's number. It is read from the job's base commit, so the change cannot move it, and what comes out must pass the same rules as every other address.
- **The version.** The deployment shows the full id of its commit, alone, on the page `verify.preview.version`. The program looks for the head of the pull request there before the first check and after the last one. When it finds another, or the pull request moved, nothing is recorded.
- **The result** is a report in the job folder, a record bound to that commit, and the commit status `factory/preview` with two numbers. The merge question and the panel say: passed, not proven, not run, or about an earlier commit. A new push has no status, so nothing has to be taken back. `factory/preview` must not be a required check.
- **The same checks.** The plan the verifier wrote is kept with the digest of the approved spec and used again after the merge, without paying again. Another spec makes it void.
- **The account.** `save-test-account` asks for the name and the password in the terminal or, since ADR-0062, in the IDE's password box, without showing the password, and puts both in the Windows Credential Manager, one entry for each set of addresses and sign-in page the committed config and the open jobs name, after showing them. When a job's config names others, there is no entry for it. Nothing is asked for while a job is held, since what was changed could be the program that takes the password.
- **Signing in** is not a step an agent can write. An agent only marks a check as `signedIn`. The check's program gets the account through its standard input, opens the configured page, and types only when the page has the configured address and path and the field is a password field. The explorer never signs in, since an agent reads what its pages show. A step that could tell an agent what a password field holds, by its value or by the name of an element around it, is refused whether the guess is right or wrong.
- **No new dependency.** Windows PowerShell calls the system's own functions. On other systems the command says that it is not supported yet.

### Consequences

- Good: the person sees before the merge what they could so far see only after it.
- Good: criteria behind a sign-in can be proven.
- Bad: **the credential store keeps the password from other people, not from programs of the same person.** The builder's commands and the project's own checks run as that person and could ask for it. The stage guard refuses the known ways, which is a net and no wall. The deployment under test gets the password as well. So the account must be a test account, with a password used nowhere else and no real data behind it. The command says so before it asks.
- Bad: the project must publish its commit id on a page, and a build of a pull request has to show the pull request's head, not GitHub's merge commit.
- Bad: on a page with a password field inside a table, rows and cells cannot be named as targets, since their names would hold the password.
- Bad: a sign-in through another host, a second factor or a CAPTCHA does not work. The browser still reaches one address only.
- Bad: a deployment that starts and ends between the two looks at the version would go unnoticed.

### Confirmation

A shared contract runs against the real store (on Windows, with throwaway entries) and its fake. Tests with a real browser sign in to a local page, refuse a page that is not the configured one, and look for the password in every file and line a check leaves.

## Pros and cons of the other options

- **2, a stage:** every project would pass it or skip it, and a deployment that never comes would hold the job.
- **3, the project's CI:** it would need a Claude sign-in there, which ADR-0041 rules out.
- **b, typed each time:** nothing is stored, but a check before and after each merge asks every time. It stays possible: save the account, check, then `forget-test-account`.
- **c and d:** readable to everything the person runs, and easily committed or logged.

## More information

- ADR-0041 (runs on the person's machine), ADR-0044 (evidence and merge), ADR-0045 (metadata only), ADR-0050 (panel), ADR-0052 (browser verifier)
- [Spec](../../.claude/specs/preview-check/spec.md), [runbook](../runbooks/verify.md)
