# The slices of the roadmap

Approved by the owner on 2026-12-30. Every one of the owner's 797 points has exactly one place here; the ids are those of [requirements.md](requirements.md), with the point numbers of the owner's own list in brackets where a slice takes only a part. A slice starts with a look at what is already there, and its spec names the points it covers.

## Stage 1: Work without a terminal

| Slice | Content | Done when | Points |
|---|---|---|---|
| 1.1 | Run, follow, stop and recover a job in the program | merged (PR 79) | 3.2 (2 to 5, 7 to 10) |
| 1.2 | Limits for a whole job, a stop without progress, three corrections | merged (PR 80) | 3.2 (6); 6t; 7r (1 to 2, 4 to 5, 7 to 9) |
| 1.3 | Setup, test account and sign-ins without a terminal | merged (PR 81) | 3.2 (1, 11) |

## Stage 2: Name, evaluation, README, installer, first real job

| Slice | Content | Done when | Points |
|---|---|---|---|
| 2.1 | The name XYPE Factory everywhere, with old settings and data kept | merged (PR 82) | 1 (1); 3.3 |
| 2.2 | Record what the evaluation needs: tool calls, version of the instructions, resources, Docker, locks, installs, connections, provider; numbers only | merged (PR 83) | 3.4e; 3.4s (1 to 8) |
| 2.3 | Dashboard: agents, quality and reviews | merged (PR 84); the numbers match jobs counted by hand | 3.4a (1 to 8, 10 to 11); 3.4q (1, 5); 3.4r (1 to 5) |
| 2.4 | Dashboard: system, filters, trends, evidence behind a number, a written definition for each score, where a poor result comes from | merged (PR 85); from a weak number to its job by clicks; no score without definition and source | 3.4; 3.4e (9 to 10, 12); 3.4s |
| 2.5 | README for senior engineers, only what is really there | merged (PR 86); every command in it was run; an independent review looks for claims without code | 3.5 (1 to 31, 33 to 40) |
| 2.6 | Installer under the new name: fresh, upgrade, data, Docker, update, removal | the automatic part merged (PR 88); the checks by hand put off by the owner on 2026-12-31, no date yet; a filled-in [protocol](../installer/protocol.md) for each | 3.6 (1 to 13) |
| 2.7 | The first complete real job, with all its evidence | after the checks by hand of 2.6; a record of the whole job and of every step that needed a person | 3.1 (1); 3.6 (14 to 17); 20w |

## Stage 3: Jira and three new agents

| Slice | Content | Done when | Points |
|---|---|---|---|
| 3.1 | One event contract for every source | merged (PR 89); the same tests pass for each source ([spec](../inbound-events/spec.md)) | 3.7 (13); 3.11 (2 to 4) |
| 3.2 | Jira in: sign-in, mapping, priorities, duplicates; GitHub Issues stay equal | merged (PR 90); tests with a fake Jira ([spec](../jira-in/spec.md)), a real test project later by hand | 3.7 (1 to 2, 8 to 11) |
| 3.3 | Jira out: states, comments, evidence, attachments, links, webhooks, retries | merged (PR 91 and 92; [spec](../jira-out/spec.md)); a cut connection or a repeated webhook does nothing twice | 3.7 (3 to 7, 12) |
| 3.4 | Triage agent; runs no code | in progress ([spec](../triage/spec.md)); reports with known answers, and attempts to mislead it | 5; 5.1 (1, 4 to 5, 8 to 17) |
| 3.5 | Refinement agent: reproduces in a browser with made-up data, with pictures and video, and writes the ticket | it reproduces a planted fault, and the ticket holds the evidence | 5.2 |
| 3.6 | Prioritizer agent: seven outcomes, always with the reason | an example with a known answer for each outcome | 5.3 |

## Stage 4: Mathematical and formal validation

| Slice | Content | Done when | Points |
|---|---|---|---|
| 4.1 | Invariants of the architecture in version control, tied to project, component, checks and owner | one without a test or check is refused; a broken one stops the job | 3.8 (15); 11 (1, 9 to 19) |
| 4.2 | Bend 2, Lean 4 and TLA+ compared, beside property tests, runtime checks and rules | planted faults: what each finds, in what time, at what upkeep; then an ADR | 3.8 (4 to 14, 25) |
| 4.3 | Checked examples: payments, access, tenants, stock, transactions, approvals, retries | each has a specification, a test of the real code and a fault that is found | 3.8 (16 to 23); 11 (2 to 8) |
| 4.4 | Formal checks as a part of any project's gate: proved, counterexample, not provable | a counterexample goes back to the builder; what is not proved is said in the pull request | 3.8 (1 to 3, 24); 7 (19); 11 (20 to 21) |

## Stage 5: Any project

| Slice | Content | Done when | Points |
|---|---|---|---|
| 5.1 | Discover what a project uses | sample projects with known answers | 4 (11 to 27) |
| 5.2 | A versioned profile a person approves; a careful general way for what is unknown | an unknown technology and a project without docs go the whole way | 1 (7); 4 (28 to 29, 37 to 38) |
| 5.3 | Layers of settings with a said order; security above project and user | an attempt to weaken security from each layer is refused | 1 (12); 4 (30 to 36) |
| 5.4 | One contract for what a technology can do, 14 capabilities | the same tests for every adapter | 1 (6, 8, 11); 4 (1 to 10); 4a |
| 5.5 | The whole quality pipeline, each check on its own with its record; only the failed one again | projects with a planted fault for each step | 3.4q (2 to 4, 7); 7 (1 to 18, 20 to 29); 7r (3, 6) |
| 5.6 | A reviewer of the architecture who only reads | changes that make the architecture worse: found and false alarms counted | 3.4q (6); 3.4r (6); 8 |
| 5.7 | Risk from what a change touches | examples of known risk, small and dangerous ones too | 9 |
| 5.8 | Approved skills and MCP servers, with the least rights per agent, project, action and stage | an agent sees only its own; another server is refused | 6 |
| 5.9 | GitLab and Bitbucket beside GitHub; the engine in CI/CD | the tests of the GitHub host pass for each | 1 (3, 10) |

## Stage 6: Many projects and teams (Phase 10)

| Slice | Content | Done when | Points |
|---|---|---|---|
| 6.1 | The exact scope of Phase 10 | approved by the owner before any code | 3.10 (1) |
| 6.2 | Many repositories kept apart, one dashboard, health and quality | nothing of one project shows in another | 1 (4); 3.10 (2 to 4, 11 to 13) |
| 6.3 | Teams, rights, policies; what a person may use kept apart from what they may do | a feature without the right does not allow the action | 3.10 (5 to 8, 15); 16 |
| 6.4 | Agents side by side, with ownership, limits, cancelling and found conflicts | two jobs that touch one file; a stop in the middle | 6p |
| 6.5 | Staging and the QA agent, who knows the requirements and not the builder | it finds a function that only looks right in the code | 10 |
| 6.6 | Delivery by risk; merging by itself off by default | an attempt against every safeguard; on only after real use | 3.10 (14, 16); 9l; 9m; 9h; 9a |
| 6.7 | A router for models, not tied to a provider | risky work never goes to a weaker model for its price | 14 |
| 6.8 | Agents for documentation and changelog, from checked changes | a document that says something untrue is refused | 15 |
| 6.9 | Scheduled maintenance that proposes | one old library leads to one proposal | 3.10 (9 to 10) |

## Stage 7: Slack, Sentry and learning from failures

| Slice | Content | Done when | Points |
|---|---|---|---|
| 7.1 | Slack, Sentry and monitoring through the contract of 3.1 | an event sent twice makes one ticket | 3.11 (1); 5.1 (2 to 3, 6 to 7) |
| 7.2 | Postmortems, and whether their actions helped | a made-up incident with a known cause | 13 |
| 7.3 | A monthly look at finished work, evidence apart from guesses | a history with a hidden pattern | 12 |
| 7.4 | Advice that makes a project easier for people and agents | a project with unclear borders gets the right advice | 12f |
| 7.5 | Defects after the merge, tied to their job | a Sentry defect shows at the right job | 3.4a (9); 3.4q (8 to 9) |

## Stage 8: Proof of the whole

| Slice | Content | Done when | Points |
|---|---|---|---|
| 8.1 | Different kinds of projects | each goes from import to a checked change without traces of another | 20u |
| 8.2 | Attacks on the box, the approvals and the checks, by an independent reviewer | every attack is a test that is refused; a report of the real limits | 3.1 (2 to 30); 20s; 20g |
| 8.3 | Crashes and recovery at any moment | no work is lost and nothing happens twice | 20r |
| 8.4 | Windows and Linux, each on its own | a protocol for each | 20c |
| 8.5 | Every point of the list ticked with evidence | all 797, those of stage 9 after it | 1 (2); 20; 22 |

## Stage 9: macOS and AWS

| Slice | Content | Done when | Points |
|---|---|---|---|
| 9.1 | macOS | the full protocol on a real Mac | 3.5 (32); 3.9 |
| 9.2 | AWS as an option, remote work included | the factory works with the cloud switched off | 1 (9); 17 |

## In every stage

| | Points |
|---|---|
| The way of work | 2; 3; 21 |
| Security and ownership of the states; proved again in 8.2 and 8.3 | 1 (5); 18 |
| Quality of the code | 19 |
