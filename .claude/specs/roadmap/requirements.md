# The requirements of the final roadmap

What the owner asked for on 2026-12-29, in short. The owner's decision of the same day: **all of it is covered at the end**, on top of the present version and without rebuilding it. macOS and AWS come last, after everything else is ready and tested.

- The owner's own list has 797 points, numbered `<id>-<n>` within the ids below. It is kept with the owner, not in this public repository. A spec names the points it covers.
- A point is done only with evidence on `master`: a test, a run or a document that shows it. Code alone, or a run with the fake, is not enough for a point that speaks of real use.
- Nothing is dropped. When a point turns out wrong or impossible, the owner decides, and the decision is written here.

The stages are in [docs/plan.md](../../../docs/plan.md), their slices in [slices.md](slices.md).

| Id | What has to be true | Points | Stage | On 2026-12-29 |
|---|---|---|---|---|
| 1 | One engine for any Git project, separate from the program people see; methods, project knowledge, technologies and the place where work runs are parts of their own; no project weakens a rule of security | 12 | 1 to 8: holds for every stage | partly there |
| 2 | Look at what is there first; reuse and extend it, replace nothing that works | 12 | 1 to 8: holds for every stage | inventory in spec.md |
| 3 | The agreed order of the slices | 1 | 1 to 8: holds for every stage | the order in docs/plan.md |
| 3.1 | Commands only from an approved list, in a closed box per task; no files, sign-ins or free network; what comes back is checked; leftovers are cleaned; attacks are tried by somebody who did not build it; the limits of Docker are said | 30 | done, then 2 | merged (ADR-0058); a run with a real `claude` is missing |
| 3.2 | Start, follow, stop, repeat checks and recover a job in the program; no terminal in ordinary use | 11 | 1 | there since 1.3; real use in 2.6 |
| 3.3 | XYPE Factory as the only name, in the program, its installer, folders, extensions, docs, workflows and messages; old installations and data go on working | 28 | 2 | since 2.1 (ADR-0063); missing: the repository on GitHub, a real upgrade in 2.6 |
| 3.4 | The dashboard says what happened, where, why and what to improve; views by project, agent and job, trends, filters, the evidence behind a number; measured and judged apart; every score defined; speed is not the goal | 2 | 2 | Evaluation and System since 2.4 |
| 3.4e | Jobs by how they ended, time per stage, retries, turns, tool calls, use and cost | 12 | 2 | recorded since 2.2 (ADR-0064); shown since 2.4 |
| 3.4a | Right the first time, rework, escalations, time and cost per success, refused reviews, failed checks, escaped defects, runs without progress, complete outputs | 11 | 2, and 7 for defects reported after the merge | shown since 2.3 |
| 3.4q | Tests, coverage, mutation, static analysis, security, architecture, regressions, defects after the merge, reopened tickets | 9 | 2, 5 for numbers from inside the checks, 7 for defects after the merge | checks and security shown since 2.3 |
| 3.4r | Findings by reviewer and severity, accepted, refused and refuted; problems of the architecture that come back | 6 | 2, and 5 for problems that come back | shown since 2.3 |
| 3.4s | Slow stages, failed connections, queue, Docker, recovered locks, failed installs, limits, providers | 20 | 2 | shown since 2.4; signs for the architecture and for missing context come in 5.6 and 7.3 |
| 3.5 | A README for senior engineers about what is really there: structure, engine, agents, states, security, checks, dashboard, setup, build, tests, platforms, limits, ADRs | 40 | 2; the parts on macOS in 9 | [README](../../../README.md) since 2.5 |
| 3.6 | An installer under the new name, tried fresh, as an upgrade and at removal; then one real task from issue to checked result, with its evidence and every step a person had to help with | 17 | 2 | installer there, the test is not |
| 3.7 | Jira beside GitHub Issues behind one seam: tickets, states, comments, attachments, priorities, links, sign-in, duplicates, retries and webhooks | 13 | 3 | tickets come in since 3.2 (ADR-0065, ADR-0066), and follow their jobs since 3.3 (ADR-0067), webhooks give hints (ADR-0068); not yet tried with a real Jira |
| 3.8 | Formal checks that fit any technology: tools compared, a trial first, none forced on a project; specifications in version control; a proof of a model is not called a proof of the code | 25 | 4 | property tests there |
| 3.9 | macOS as a full platform: paths, processes, Docker, rights, packaging, updates; the same rules of security | 18 | 9: after everything else is tested | not started |
| 3.10 | Many projects kept apart, teams and rights, shared rules, scheduled maintenance, health and quality over time, merging of low risk after real use has shown the risk rules hold | 16 | 6 | not started |
| 3.11 | Slack and Sentry after the formal checks; one contract for events from every source, designed early | 4 | 7; the common event contract in 3 | the contract since 3.1 (ADR-0065) |
| 4 | Nothing assumed about language, tools or tracker; a project is discovered, its profile proposed and approved by a person; layers of settings with a said order; what is unknown gets a careful general way | 38 | 5 | partly there: `setup` |
| 4a | One contract for what a technology can do, from build to deployment, with its commands and evidence; a missing part does not stop the rest | 16 | 5 | partly there: `toolchains.ts` |
| 5 | Three more agents, each with a contract of its own | 2 | 3 | not started |
| 5.1 | Triage: takes reports from every source, puts them in one form, finds duplicates, says what is real and what touches security; runs no code | 17 | 3; Sentry and Slack reports in 7 | reports of GitHub, Jira and people (ADR-0069), tested with a fake agent; how well it judges is not measured yet; missing: Sentry, Slack, monitoring, logs of production |
| 5.2 | Refinement: reproduces a report in a browser with made-up data, with steps, pictures and video; says which parts are touched, how large it is and what is missing; writes the ticket | 18 | 3 | partly there: the explorer |
| 5.3 | Prioritizer: weighs value, harm, risk, cost and readiness; ready, unclear, blocked, duplicate, later or urgent, always with the reason | 20 | 3 | not started |
| 6 | The builder gets approved instructions, docs, skills and servers; the least rights per agent, project, action and stage | 13 | 5 (skills, MCP permissions) | partly there |
| 6p | Independent tasks at the same time, each in its own place, with limits, cancelling, safe joining of results and found conflicts | 11 | 6 | not started |
| 6t | At most 100 turns by default; at the limit everything is kept and a person decides; no progress is noticed before; a retry never starts the limits anew | 10 | 1 | partly there: a limit per stage |
| 7 | Checks a machine can repeat, from format to formal proof, as far as the technology has them; each with result, time, output and evidence | 29 | 5 | partly there: checks from the manifests |
| 7r | Up to three corrections by default; only the failed check again where that is enough; the same failure twice goes to a person; no agent changes the limit or calls a failed check passed; no paid model in CI | 9 | 1 | partly there |
| 8 | Reviewers who only read, never see how the builder thought, and get the ticket, spec, change and evidence; they judge the architecture too; a second look may doubt findings but not failed checks | 25 | 5 (the lens for the architecture) | partly there: four lenses and the refuter |
| 9 | Risk from what a change touches, not from its size: services, data, contracts, sign-in, money, infrastructure, way back | 18 | 5 | partly there: risk rules and reach |
| 9l | Low risk: may merge by itself after every check, review and proof | 1 | 6 | not started |
| 9m | Medium risk: a person reads it first | 1 | 6 | there: a person merges |
| 9h | High risk: a person has to approve; migrations, money, rights, security, private data, infrastructure; merging, staging and production are separate decisions | 6 | 6 | there: a person merges |
| 9a | Merging by itself: off until switched on, by rule and risk, recorded, reversible, stopped by any failed check, open finding or missing evidence | 8 | 6 | not started |
| 10 | A stage on staging with smoke, integration and end-to-end tests; a QA agent that uses the product as a person would, from the requirements alone, with evidence; a ticket closes only when its conditions hold | 18 | 6 | partly there: browser checks before and after the merge |
| 11 | Rules of the architecture that always hold, each with id, scope, severity, check, tests, state and owner; formal means in proportion to the risk, never claimed without them | 21 | 4 | partly there: properties of a job |
| 12 | A look at the last 30 days: what changes often, breaks again or needs people; proposals with evidence apart from guesses; no rule changes by itself | 25 | 7 | partly there: `retro` |
| 12f | Help projects to clear borders, small interfaces, good names, findable docs, repeatable tests and clear owners | 12 | 7 | not started |
| 13 | After a serious failure: what, harm, time line, cause, missing checks, new tests, owners; whether the factory itself has to change; whether that helped | 17 | 7 | not started |
| 14 | Models chosen by difficulty, risk, needs, cost and rules, with the reason kept; cheaper only where it is safe; not tied to one provider | 16 | 6 | a person chooses per step |
| 15 | Docs and changelogs from checked changes; ADRs kept; no comments that repeat code; a person still approves decisions of the architecture | 10 | 6 | not started |
| 16 | What a person or an organization may use, apart from what they are allowed to do; no global feature flags; recorded | 11 | 6 | not started |
| 17 | AWS as an option for hooks, records, dashboard and teams, with its costs said; work stays local first; the three ways to use Claude kept apart; no passwords collected | 19 | 9: after everything else is tested | local-first is there; the rest not started |
| 18 | The engine owns the states and survives crashes; events kept; steps safe to repeat; cancelling; the least rights; secrets apart; strict inputs and outputs; agents cannot skip, approve, merge, lower a risk or change their list; the hub sees metadata only | 29 | 1 to 8: holds for every stage | mostly there; checked again in 8 |
| 19 | Strict types, linters, tests of architecture, coverage, mutation, ADRs, scans, tracing from spec to pull request; no silent failure, no needless layers; upstream and own patches apart | 24 | 1 to 8: holds for every stage | mostly there |
| 20 | Done means tested, also when it fails, documented, observable and seen to run | 10 | 1 to 8: holds for every stage | checked in 8 |
| 20u | Tried on projects of different kinds: TypeScript, Python, one more, one without docs, one with an unusual build | 7 | 8 | not started |
| 20w | One real task through every stage with the real Claude Code, everything recorded | 11 | 2, and again in 8 | not started |
| 20c | Windows, macOS and Linux each on its own | 1 | 8 for Windows and Linux, 9 for macOS | not started |
| 20s | Attacks on the box and on what comes back from it | 1 | 8 | partly there: `test:box` |
| 20r | Crashes, cut-off processes, left locks, retries and restarts | 1 | 8 | partly there |
| 20g | No agent gets past an approval or a check | 1 | 8 | partly there |
| 21 | Small steps in the agreed order; each with status, gap, design, files, security, migration, tests, acceptance, evidence and docs; seven honest states of work; nothing destructive, risky or paid without a yes | 28 | 1 to 8: holds for every stage | the way of work |
| 22 | A universal, safe, observable factory for the whole way from a signal to its own improvement; reliable work before many agents | 6 | 8 | the measure of the whole |
