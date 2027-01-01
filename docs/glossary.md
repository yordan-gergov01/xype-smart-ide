# Glossary

Domain language for XYPE Factory. Use these terms in code, specs, tickets and commits. Definitions say what a thing **is**, not how it is built. Maintained with the `domain-modeling` skill.

## Product

**XYPE Factory**: the standalone IDE: a Code-OSS fork with the `xype-ai` extension built in, a layer over the user's own Claude Code.
_Avoid_: the app, the tool

**Software factory**: the pipeline that takes a ticket through intake, spec, build, gate, review and risk to a pull request with evidence.
_Avoid_: the bot, automation

**Project**: a repository the factory works on, with its own `.factory/` overlay.
_Avoid_: repo (when the factory's view of it is meant)

**Team**: a group of developers sharing the hub's view of their projects.

**Dashboard**: the React app that shows the board, inbox, productivity, cycle time and spending, in the IDE and in the browser.

**Dashboard host** (`Host`): where the dashboard runs, a browser tab or an IDE webview; it decides how the hub is reached and who picks the theme (ADR-0051).

**Relay** (`HubRelay`): the extension's half of the dashboard in the IDE; it does on the hub what the page asks for in messages, and nothing else (ADR-0054).

**Factory panel**: the view in the IDE where a developer sees jobs, reads specs and evidence, and approves.

**Home**: the page XYPE Factory shows in an empty window: start actions and recent projects.
_Avoid_: welcome page (upstream's own page, which is off)

**Code-OSS**: the MIT-licensed source of VS Code, which XYPE Factory is built from. Called **upstream** in `fork/`.
_Avoid_: VS Code (Microsoft's product, built from the same source)

**Upstream pin**: the one Code-OSS release, by tag and commit, that XYPE Factory is built from.

**Product overlay**: `fork/product.json`, the values that replace Code-OSS's own names, ids and gallery.

**Factory panel**: the `xype-ai` view in the IDE: the board of a project's jobs and a page per job, read from `.factory/jobs/`.

**Built-in extension**: an extension shipped inside the IDE, which a user cannot uninstall: `xype-ai` and `xype-home`.

**Design tokens**: the named brand colours and fonts from xype.io that every XYPE surface uses.

## Factory

**Job**: one ticket's way through the factory, from intake to merge; identified by its job id.
_Avoid_: task, run (a run is one stage's process)

**Stage**: one step of a job: intake, spec, build, gate, review, risk, pr, merge, verify.

**Spine**: the deterministic program that holds each job's state, runs its stages in order and refuses steps out of order; CLI `xype-factory`.
_Avoid_: orchestrator agent

**Job file**: `.factory/jobs/<id>/job.json`, the job's state; only the spine writes it.

**Orchestrator**: the spine's code that runs a job's stages in order (`xype-factory run`): one step per stage, then the event; never a prompt.

**Worktree**: the job's own git worktree on `factory/<id>`, under `~/.xype/worktrees/`, where its agents and gate run.

**Base**: the project commit a job started from; the job's copy of the committed overlay of that commit lives in `.factory/jobs/<id>/base/`.

**Project docs**: `project-docs.md`, the list of a project's own documentation that the spine makes from the base commit; every agent of a job reads it before anything else.

**Mutant**: a copy of the code with one deliberate mistake; a test must fail on it. The **mutation score** is the share of mutants the tests noticed.

**Trouble**: something outside the agents' work that failed or had to be mended (Docker, git, the code host, the browser, Claude, a lock, the tracker), kept as one word with its stage.

**Instructions digest**: twelve digits that stand for the text an agent was given to work by; another digest means other instructions.

**Scores**: what `xype-factory scores` counts from the jobs on this machine (first-time shares, stops, cost, reviewers' findings); counts only, never one total.
_Avoid_: rating, grade

**Signal**: a kind of trouble a job had, told from its record by code (`checks-failed`, `limit-reached`, ...); it counts when at least two jobs show it.

**Retro**: one run of `xype-factory retro`: an agent reads the jobs behind the signals and proposes changes to `.factory/`, each decided by a person.
_Avoid_: retrospective, self-improvement

**Hidden tests**: tests written from an issue before anyone works on it and shown to neither side of a comparison. **Right the first time**: the first result passes all of them and the project's checks.

**Exchange folders**: `.xype-in/` (inputs the spine writes for a stage) and `.xype-out/` (the one file an agent writes) in a worktree; rewritten every run and never committed.

**Integrity check**: the snapshot the spine takes around every agent run and gate (shared git hooks and config, refs other than the job's branch, the job folder); a change the spine did not make fails the stage.

**Run lock**: `run.lock` in the job folder, held while `run` works on a job or a person's decision is taken. It names its process and the time.

**Abandoned lock**: a lock whose process is gone, or that was written when the computer had been running for longer than now. `recover` removes it and compares the step that was cut off (ADR-0060).

**Activity**: `activity.jsonl` in the job folder, what the last run did line by line: the spine's steps and the tools agents used, never their text (ADR-0060).

**Limits of a job**: the turns, estimated cost and working time all runs of a job may use together, from the block `job` of `.factory/config.json`. At a limit a person decides whether the job may use as much once more (ADR-0061).
_Avoid_: quota

**Correction**: a build that answers failed checks; three in a row by default, then a person decides.

**No progress**: an agent makes the same call again and again with nothing new written in between, or the checks fail in the same way as before the last build. The spine then stops for a person.

**Sign-in method**: what `claude auth status` reports as `authMethod`; the factory runs only on `claude.ai`, the user's own subscription.

**Original text** (of a job's document): the document line by line as it is in the job folder, behind "Show original" on the job's page; an approval holds for it, not for its readable form.

**Runner**: the seam through which the spine runs one stage's agent; the real adapter spawns the user's `claude -p`, the **fake runner** replays recorded sessions.

**Fake claude**: `fake-claude.mjs`, an executable stand-in for the `claude` binary that checks the flags it gets and prints a recorded session; tests run the real runner against it.

**Stage guard**: what every stage run carries from the pack: the user's and the pack's settings only, a fail-closed PreToolUse hook that allows the file tools and the box, no other MCP server, and the fixed deny rules.

**Box** (closed box): the Docker container in which an agent's commands and the gate's checks run, without a network or anything of the machine (ADR-0058). `box.Dockerfile`, `install.sh` and `box.json` describe a project's box.

**Box server**: the spine's small program through which an agent runs a listed command in its box; it brings the changed files back after checking them.

**Fixed deny rules** (`FIXED_DENY`): permission rules the runner appends to every stage's `--disallowedTools`; callers cannot remove them.

**Billing variables**: environment variables that would switch Claude Code to API-key or cloud-provider billing; the runner never hands them to `claude`.

**Recorded session**: a stream-json transcript used as a test fixture by the fake runner and the fake claude. The first ones are synthetic, written to the documented shapes; real recordings of sample repos replace them, scrubbed of paths and names.

**Agent**: a Claude Code subagent definition that does the open-ended work of one stage (intake, spec-writer, test-writer, builder, reviewer, refuter, risk-assessor, verifier, explorer, retro).

**Spec approval**: the human decision that a job's spec may be built; always required. It holds for the exact text the person was shown (`spec-approved` keeps its sha256).

**Owner notes**: `owner-notes.md` in the job folder: the person's answers to intake and requested spec changes, oldest first; intake and the spec writer read them, and they win over the issue.

**Property**: a statement in the spec that holds for every input or every order of operations (`P1. ...`), so a property-based test can check it; required from medium risk on.

**Property test**: a test that checks a property over many inputs; written by the test writer from the approved property.

**Test writer**: the agent that turns the issue and the approved spec into tests before the build. It never sees the build, and the builder cannot change its files.

**Dispute**: the builder's refusal of a test that does not fit the spec (`dispute.md`); the test writer answers it once for a spec, then a person decides.

**Tests commit**: the test writer's files alone on the job's base; every commit of the build takes them from there.

**Escape hatch**: a change that makes a check pass without meeting it (a skipped or deleted test, a silenced checker, an unproved part); it puts the job in the high band.

**Process group**: everything one step starts; the spine ends all of it with the step (on Windows through a job object).

**Risk guess**: intake's first estimate of the band, from the issue alone; it decides only how strict the spec must be, never the band.

**Gate**: the project's `checks.sh` from the base commit, run by the spine on each build in a new closed box with a timeout; only exit 0 passes, and a failure returns its log to the builder.

**Lens**: one review perspective (code, tests, security, UX) with its own reviewer agent.

**Finding**: one problem a reviewer reports, with a severity (blocker, major, minor) and a concrete failure scenario; blockers and majors send the change back.

**Settled findings**: how many findings of each severity a lens raised in a round and how many the refuter rejected, counted once the round has its outcome.

**Evaluation report**: the hub's counts of how agents, checks and reviews did in the jobs that ended in a period; no total score.

**Measure**: one question about a job with the answer yes, no or not known (`checks_first`, `trouble`, ...); a share counts the yeses of the known, and the same measure lists the jobs.

**System report**: the hub's counts of what went on around the agents in a period, in open jobs too, and of the jobs that are open now.

**Sign**: something that went wrong around the agents, counted by the system report (`docker`, `install_failed`, `rate_limit`, ...). Not a cause by itself.

**Refuter**: the agent that tries to refute each finding before it counts.

**Contested finding**: a security finding the refuter rejected on the medium or high band; it makes the change high risk and stays for the person who merges.

**Deep checks**: a project's optional `deep-checks.sh`: slower checks the gate adds on the medium and high bands.

**Review round**: one pass of all lenses over a build; at most two, then the job needs a human.

**Job status**: where a job stands within its stage: active, waiting-human (a person must decide: spec approval, merge), needs-human, done or rejected.

**Job lock**: `job.lock` next to the job file, held by the spine while it changes a job, so two processes never fork it.

**Human event**: a transition only a person may cause (approve or send back a spec, record the merge, close merged work that is not proven, resume, cancel); the CLI accepts it only from a person: at an interactive terminal, or in a dialog of the IDE.

**Needs-human**: the state of a job the factory cannot finish on its own: unclear intake, failed review rounds, or an escalation.

**Risk band**: low, medium or high; set by rules and raised, never lowered, by the risk-assessor.

**Rule band** (`ruleBand`): the band the pack's and the overlay's risk rules, the reach and the escape hatches give a job's diff, set at each gate pass and never lowered; the floor for the risk stage and the basis for review lenses.

**Reach** (of a change): the files that use a changed one, counted from the imports of the base commit; ten direct users raise the rule band to medium, and nothing lowers it. Changed files whose use imports cannot show are **unknown**.
_Avoid_: blast radius

**Read first** (`read-first.md`): the spine's list of the changed files with a risk rule of their own or the most users, in the pull request and the panel.

**Model choice**: the model a person chose for a step (or for all) of a project, kept in `<XYPE_HOME>/models/`; it takes the place of the project's model from the next run on and is never committed. What there is to choose from comes from the person's `claude`.

**Risk rules**: named lists of path globs with a band, in the pack (`defaultRiskRules`) and in `.factory/risk.json`; an overlay adds rules and never lowers the pack's.

**Evidence**: the record of a job's stages, verdicts, gate results and risk band, written into the PR and confirmed by the commit status `factory/evidence`, which the spine sets on the published commit and no other.

**Code host** (`CodeHost`): the seam the spine publishes through: GitHub with `gh` and git now. It pushes the job's branch, sets the evidence status and opens the pull request.

**Verifier**: the agent that writes browser checks for the approved spec's acceptance criteria, before or after the merge; it never sees the browser and never decides a result.

**Browser check**: a short list of steps from a closed set, written by the verifier as data for one acceptance criterion; the spine's own program runs it, and only its exit code can make it pass.
_Avoid_: browser test, test script

**Configured address**: the origin in the `verify` block of `.factory/config.json`, where merged work is deployed for checking; nothing else is reachable from a browser check.

**Preview address**: the origin in `verify.preview` where a pull request is deployed before its merge, fixed or with the pull request's number.

**Check before the merge** (`check-preview`): the browser checks at the preview address while a job waits for its merge. Its result counts for one commit only and moves no job.
_Avoid_: preview test, pre-merge gate

**Test account**: the account the browser checks sign in with, kept in the system's credential store (`TestAccountStore`), never seen by an agent.

**Browser checker** (`BrowserChecker`): the seam that runs one browser check: Playwright with an installed browser now.

**Waived**: how merged work ends when a person closes it although not every criterion is proven (`verify.waived`).

**Explorer**: the agent that looks for problems at the configured address; it asks for visits as data and reads what the pages showed, without a browser, network or code of its own.

**Night**: one run of `explore` or `explore-unattended`, with one set of caps for all its rounds.
_Avoid_: exploration run, session

**Reproduced finding**: a problem the explorer claims and the tool confirmed: the wrong state shown in two new browsers, the right one missing at the same place.

**Proposal**: a GitHub issue without the label `factory` that asks a person to decide; from the explorer or the retro, later also from the inbox.

**Fingerprint**: the 16 hex characters at the end of a proposal, made from the page and the wrong state (explorer) or the signal and the file (retro), so the same thing is proposed once.

**Trust boundary**: the `factory` label and the issue's author; only an open, labelled issue opened by someone who can write to the repository enters the factory by itself, a Jira ticket only after a person has read it, and the text is data, never instructions.

**Inbound source** (`InboundSource`): anything work comes from: GitHub with `gh` and Jira Cloud now, Slack and Sentry later. An adapter only tells what waits, reads it and says who may start work; `admitIssue` decides.

**Inbound event**: a pointer to something that waits at a source, its name and a ref (`github` and `74`), with no text. Not an event of the state machine or of the hub.
_Avoid_: event alone, notification

**Inbound report**: what the source says about a ref when the spine asks: title, body, link, state, labels, author. It never reaches the hub.

**Issue source** (`IssueSource`): a tracker, that is an inbound source whose tickets carry labels.

**Report**: what somebody, or a tool, says is wrong or wanted, before anything in the factory starts from it: an open issue or ticket without the label `factory`, or a text a person adds. Not an inbound event, which points to something that was let in.

**Report source** (`ReportSource`): where reports wait: GitHub, Jira, and what was typed on this computer.

**Triage**: the agent, and the command, that put new reports into one form: kind, real or not, duplicate, the parts it touches, security, and what a person has to find out. It changes nothing (ADR-0069).

**Sorted report** (`SortedReport`): a report after the triage, kept on this computer only.

**Ticket**: an issue in Jira, named by its key (`ABC-12`). Its job is `jira-abc-12`.

**Ticket source** (`TicketSource`): a tracker that vouches for no author, so a person picks a ticket and reads it before a job starts: Jira Cloud.

**Ticket board** (`TicketBoard`): what writes to a ticket: a status, one comment, a file, a link. Everything can be done again without standing there twice (ADR-0067).

**Mark**: a random word of one job by which the factory finds again what it wrote at a ticket.

**Moment**: one of three points of a job a project can give a status in its tracker: *started*, *review*, *finished*.

**Issue block**: the title and body in `issue.md` between `<<<ISSUE-TEXT <nonce>>>` and `<<<END ISSUE-TEXT <nonce>>>`, with a random nonce per job, so the text cannot fake the end of its block.

**Watch**: `xype-factory watch`; after one yes it polls for new `factory` issues and runs each new job up to spec approval, one at a time, at most five per session.

**Standards pack**: the versioned package of templates, agents, lenses, rubrics, risk rules, conventions and hooks shared by all projects.
_Avoid_: rules pack

**Overlay**: a project's `.factory/` folder: its `checks.sh`, risk rules, standards additions and `config.json`; it overrides the pack. `xype-factory init` creates it from the pack's templates and never overwrites it.

**Setup**: `xype-factory setup`; gets a project ready for its first job: proposes its checks, reports what is missing and tries the checks. It may be run again.

**Trial** (of the checks): one run of `checks.sh` on the current commit in a closed box, before any job, to see that the project passes its own checks.

**Factory config**: `.factory/config.json`: parallel jobs, review rounds, and model, turn and budget caps per agent stage; validated strictly when read.

**Hub**: the metadata-only service that collects job events across projects, receives webhooks, keeps the inbox and serves the dashboard.
_Avoid_: server (when the hub is meant), backend (that is the hub's API process)

**Run store**: the hub's tables of job metadata across projects: jobs, stage transitions, verdicts, risk bands, times and estimated cost.
_Avoid_: job store (that is the spine's local `JobStore`)

**Factory event**: one message a spine sends the hub about a job: created, a transition, a finished agent run or run of the checks, a trouble, a review verdict, settled findings or a checked document; metadata only (ADR-0047).

**Ledger**: the hub's `job_events` table, one row per accepted factory event; it makes repeats harmless and orders the live stream.

**Outbox**: the folder in the user's XYPE home where factory events wait until the hub has them (ADR-0053).

**Job observer**: what the spine tells about a job after each change; it has no say in the job.

**Position**: an event's place in the ledger; a client resumes the live stream from the last one it saw.

**Live stream**: the server-sent events of `GET /api/v1/stream`: a team's jobs as they change.

**Cycle time**: the time from a job's creation to its merge, whether or not the merged work is verified yet; waiting time is the part it waited for a person (waiting-human or needs-human), working time is the rest.

**Webhook**: an address at the hub where a tracker tells, signed, that a ticket changed. An admin makes one per team with `create-webhook`; its secret is stored nowhere (ADR-0068).

**Delivery**: one request of a webhook; the same one sent again counts once.

**Hint**: the number of a ticket's newest change, as the hub heard of it. It makes the spine read the ticket; it never stands for the ticket's text or status.

**Inbox**: proposals from outside (Jira, Slack, Sentry) waiting for a human to turn them into tickets or reject them.

**Proposal**: an inbox item; it becomes a ticket only after a human confirms it.

**Estimated cost**: the `total_cost_usd` Claude Code reports per stage; an estimate from a price table, not a bill.

## Code structure

**Feature**: one hub module (auth, health, the run store, and later the inbox and webhooks) as it appears in the server: a package per layer under `backend/api`, `backend/services` and `backend/dal` (ADR-0006).
_Avoid_: package (means a Python distribution here)

**Layer**: one of `api` (transport), `services` (business rules) and `dal` (data access); imports point only downwards.

**Correlation id**: the id that follows one request across the edge, the backend and its stores (`x-correlation-id`); it appears in every log line and span of that request.

**Readiness**: whether a service can reach every dependency it needs right now (`/readyz`); liveness (`/healthz`) only says the process runs.

**Schema owner**: the database role that owns the schema; only the one-shot migrate service uses it.

**Runtime role**: the database role the backend connects with; it reads and writes rows but cannot change the schema.

**Clock**: the seam that tells services the current time, so tests control it.

**`ci-ok`**: the one required CI check on master; it passes when every CI job passed or was skipped because its paths did not change.

**Contract suite**: one set of tests that a fake and every real adapter of an interface must all pass (`server/tests/support/contracts`).

**Network guard**: the test-session guard that refuses every connection from the test process to a host other than this machine (ADR-0012).

**SecretBytes**: a buffer holding a credential or key that never prints its content and is wiped right after use.

**Edge proxy**: the only container with a published API port; it serves the dashboard and forwards the API to the backend, which has no route outside the stack.

**Principal**: who is calling, as the hub authorizes it: user, team and role.

**Client credentials**: the `client_id` and secret an admin creates for one developer; the secret is shown once and stored only as a peppered HMAC (ADR-0014).

**Token family**: the chain of refresh tokens that starts with one login. Each refresh revokes the presented token and issues the next; presenting a revoked one revokes the whole family.

**Pepper**: the server-side key under which client secrets and refresh tokens are HMACed before they are stored, so a database dump cannot be checked offline.

**Dev CA**: the local certificate authority in `deploy/certs/` (never committed) that issues one server certificate per TLS service of the stack; name constraints limit it to the stack's names (ADR-0036).
_Avoid_: self-signed certificate (each leaf is signed by the CA)
