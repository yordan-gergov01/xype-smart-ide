# Roadmap: inventory and order of work

From the owner's final roadmap of 2026-12-29, compared with the code on 2026-12-29 (`master` at `4911615` and the branch `feat/isolation`). The stages and the slices are in [docs/plan.md](../../../docs/plan.md), and every requirement is in [requirements.md](requirements.md); this file says what exists, what is missing and what each step needs. Each slice updates its row.

Statuses: not started, in progress, blocked, implemented, tested, merged, verified (seen to work in real use by the owner).

## 1. Agreed order

| # | Slice | Status | Exists | Missing |
|---|---|---|---|---|
| 1 | 4.10 Isolation, and the settings in one place | merged, not verified | ADR-0058, `packages/factory-spine/src/box/`, `.factory/box.*`, tests with real Docker, an independent security review | a run with a real `claude` (owner) |
| 2 | 4.9 Runs without a terminal | implemented ([its spec](../no-terminal/spec.md)), not verified | job page, documents, approve, reject and cancel in the panel (4.6, 4.7) | real use in the installed program (owner) |
| 3 | 8.2 The name XYPE Factory | not started | | rename with a move of the installed program's settings; ids in the database and in migrations stay |
| 4 | 9.6 Evaluation of the agents | not started | `scores` and `retro` in the CLI; Board, Spending and Cycle time in the dashboard | the view, a version of the instructions per run, tool calls, box and lock events; every number with its definition and source |
| 5 | 3.8 README | not started | module READMEs | the root README |
| 6 | Installer and the first complete real job | not started | `ide-installer.yml`; real runs so far reached the build | fresh install, upgrade, removal, one real issue to a merged pull request with its evidence |
| 7 | 6.2 Jira | in progress | reading tickets, each person's own sign-in, jobs with keys (roadmap 3.2, ADR-0066); tickets follow their jobs, webhooks give hints (3.3, ADR-0067, ADR-0068) | a try with a real Jira |
| 8 | 9.7 Mathematical validation | not started | property tests, CrossHair, mutation testing, semgrep (ADR-0055) | a trial with planted mistakes, then an ADR |
| 9 | 10 Many projects and teams | not started | any project on github.com (3.7) | its scope, written before the work |
| 10 | 6.1, 6.3, 6.4 Inbox, Slack, Sentry | not started | the contract for all sources (roadmap 3.1, ADR-0065) | the adapters, proposals to a person |
| 11 | 8.3 macOS | not started | process groups for POSIX; the box needs only Docker | an audit of paths, processes, packaging; CI on macOS; a Mac to try it on |

## 2. Requirements beyond the agreed slices

| Requirement | Today | Where it goes |
|---|---|---|
| Turn limit of 100 by default | 100 by default for the build, configurable per stage, and limits for a whole job that only a person raises (4.9, ADR-0061); at a limit the worktree, the reason and what the agent did are kept | none |
| Stop when there is no progress | the same call again and again, or checks that fail in the same way after a build (4.9, ADR-0061) | none |
| Project profile from discovery, approved by a person | `setup` finds the toolchains, proposes checks, the box and the commands, and tries them | grows with slices 7 to 9; unknown toolchains already end in a question, not in a guess |
| Layers of settings, security never weakened | the pack's stage guard and `FIXED_DENY` are above the project's `.factory/` | organization and user layers with Phase 10 |
| Triage, refinement and prioritizer agents | the triage sorts reports (3.4, ADR-0069); the explorer finds problems of a deployed project; intake checks one issue | with the inbox (6.1) |
| Least privilege for MCP servers | an agent gets file tools and the box, no other server | a list per agent, when a project first needs one |
| Independent reviewer and refuter | done (4.4); reviewers read only and never see the builder's session | the refuter cannot override a check: keep |
| Risk by reach, not by size | done (3.6, 9.5) | rules for payments and migrations are the project's `risk.json` |
| Automatic merge for low risk | none; a person merges | Phase 10, off by default, after real use |
| Staging, smoke tests, QA agent | checks of the deployed pull request and after the merge (7.1, 7.3) | the QA agent with Phase 10 |
| Invariants of the architecture with an id and a status | properties per job in its spec | 9.7 |
| Improvement proposals, postmortems | `retro` proposes, a person confirms (9.3) | postmortems with Sentry (6.4) |
| Choice of models | per step, by a person (4.7) | a rule-based choice only after 9.6 can measure it |
| Documentation and changelog agents | none | stage 6 |
| Rights per user, no global feature flags | `team_id` in the hub | Phase 10 |
| Cloud | the hub is optional, a job runs without it | stage 9, after everything else is tested |

## 3. What holds for every slice

- The spine owns the state; no agent skips a stage, lowers a risk, approves, merges or changes the list of commands.
- Tests and CI never run a real `claude`. Only the owner runs real jobs.
- A slice is done when its failure and recovery paths are tested and its documents say what is true, limits included.
- "Verified" needs the owner's own use, not a fake run.
