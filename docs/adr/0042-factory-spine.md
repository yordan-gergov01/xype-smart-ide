# 0042 — Spine: state machine, deterministic orchestrator, `job.json`

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §1.2, §2.2, §3

## Context and problem statement

A job moves from a ticket to a merged pull request through fixed stages with human decisions in between (brief §3). Something must hold the job's state, decide which stage runs next, and refuse steps out of order. That can be a Claude session following a skill, or ordinary code.

## Decision drivers

- The stage order and the gates must hold even when an agent misbehaves.
- One writer of a job's state, so it never forks.
- Works without the hub; the hub only mirrors metadata.

## Considered options

1. **A TypeScript spine with a state machine, the only writer of `.factory/jobs/<id>/job.json`, that spawns one runner per stage.**
2. A `/factory` skill inside one Claude Code session that orchestrates.
3. The hub as orchestrator.

## Decision outcome

Chosen option: **1**, because control flow belongs in code: deterministic, testable and out of reach of prompt injection.

- **Package.** `packages/factory-spine`, CLI `xype-factory`.
- **State.** `.factory/jobs/<id>/job.json` holds the stage, history, verdicts, risk band, times and estimated cost. Only the spine writes it, atomically (write to a temporary file, then rename). Stage outputs (`intake.md`, `spec.md`, `build.md`, `round-N/review-<lens>.md`) sit next to it; `jobs/` is git-ignored.
- **Transitions.** The allowed transitions are a table in code. A transition whose preconditions fail (review without a passed gate, merge without complete evidence, more than 2 review rounds) is refused with a typed error, and the job goes to needs-human where the brief says so.
- **Concurrency.** At most `parallel_jobs` (default 3) jobs run at once; each in its own worktree.
- **Events.** Every transition emits a metadata-only event; the hub consumes them from Phase 5 (ADR-0045).
- **Skill.** A `/factory` skill may exist inside Claude Code as a convenience that calls the CLI; it never holds state.

### Consequences

- Good: the pipeline can be tested end to end with the fake runner.
- Good: a crashed agent leaves a consistent job that can resume.
- Bad: more code than a skill; every new stage is a code change.

### Confirmation

Unit tests drive every transition and every refusal through the public CLI or API; an end-to-end test walks a job through all stages with the fake runner (Phase 3 exit criterion).

## Pros and cons of the options

### Spine in code

- Good: deterministic, testable, one writer.
- Bad: less flexible than a prompt.

### Skill-driven session

- Good: little code.
- Bad: the order of steps is a request to a model, not a rule.

### Hub as orchestrator

- Bad: the factory would stop working without the hub, and the hub would need code access.

## Amendment: the orchestrator (slice 4.0)

- **`xype-factory run <id>`** runs one job in the foreground until it waits for a person, needs one, or ends. One job per process; `parallel_jobs` comes later.
- **The step table.** Each agent stage is a step in code (`stage-steps.ts`): it runs its agent or the gate, checks the output and returns the event; the transition table still decides what follows. A failed agent run, a missing or invalid output, a build without a commit, or three failed gates in a row send `stage.failed`.
- **Worktrees** live at `<XYPE_HOME or ~/.xype>/worktrees/<project>-<hash>/<id>` on `factory/<id>`, outside the project, and are removed when a job is done or rejected; the branch stays.
- **The base.** On a job's first run the spine records the project's `HEAD` as its base and copies the committed overlay of that commit into `.factory/jobs/<id>/base/`; the job reads its config, risk rules, `checks.sh` and agent additions only from there, never from a worktree.
- **Exchange folders.** Agents cannot read `.factory/`, so the spine writes a stage's inputs into `<worktree>/.xype-in/` and reads the one expected file from `.xype-out/`; both are rewritten every run, excluded in git, and every output is checked (no links, size, UTF-8, first line) before it is copied to the job folder.
- **Run lock.** `run.lock` in the job folder keeps two `run` processes off one job.
- **Tree checks.** After every agent the worktree must be on `factory/<id>` at the same commit, and only the builder, and since slice 4.8 the test writer, may leave changes, which the spine commits (slice 4.3). The branch must still contain the base. The gate's commit is recorded (`gate-head`) and review and risk refuse to run on any other. Reviewers, the refuter and the risk assessor get the branch's diff (`changes.diff`, size-capped), since they cannot run git.
- **Stops.** A run whose signal fired is a stop, even when `claude` or the checks ended normally first: no event is sent and the job stays where it was. Showing the plan before the y/N question writes nothing; the base is recorded only once the run starts.
- **Finished jobs.** The worktree goes when a job is rejected by intake or cancelled, or when the merge is recorded.

## Amendment: GitHub intake (slice 4.1)

Decided by the owner on 2026-12-21.

- **Issue source seam.** The spine reads issues through `IssueSource` (list labelled issues, get one, ask whether a login can write). GitHub is the first adapter, through the user's own `gh`; Jira follows in Phase 6 behind the same seam. Adapters only report; `admitIssue` in the spine decides.
- **Who may bring text in.** An issue enters only if it is open, labelled `factory`, and opened by someone with write, maintain or admin access to the repository. The label alone is not enough: a triager can add it and an issue template can add it automatically, while the author, who may be anyone, can still edit the text afterwards. Requiring a writer as author closes both. Someone else's issue enters when a writer opens it again. Considered: any author with a snapshot read by the owner at spec approval (open to injected text the owner must catch); a writer as the last labeller (still open to later edits by the author).
- **The issue block.** `issue.md` is written once at `create`; the title and body sit between marker lines with a 128-bit random nonce, so the text cannot end its own block. Comments never enter. Agents are told the block is data.
- **`gh` like git.** By absolute path, no shell, an empty working folder, the host and repository named on every call (`github.com/owner/name` from the project's `origin`), no `GH_HOST` or `GH_REPO`, strict parsing, answers for another repository or a pull request refused, errors that name the command only. The user's `gh` sign-in is used and never read.
- **`watch`.** Polling, not webhooks: it works on a laptop without the hub (ADR-0045). One y/N covers a watch: the plan, the base commit and a cap of five new jobs, run one at a time up to spec approval. Any run error ends it.
- **Credentials.** Agents never get `GH_TOKEN`, `GITHUB_TOKEN` or the enterprise forms; the stage guard refuses `gh`, and the test network guard refuses the real `gh` like the real `claude`.

## Amendment: spec approval (slice 4.2)

- **A person approves a text, not a file name.** `approve-spec` shows the spec, asks, and records the sha256 of exactly what was shown; later stages refuse any other text. The integrity check covers changes during a run; this covers a spec changed between runs. It does not prove who wrote the record: a process that can rewrite both files could forge it, which stays an accepted risk while builds run without a sandbox (ADR-0041).
- **What is shown is what is there.** The spec comes from an agent that read outside text, so terminal escapes, bidirectional overrides, other invisible characters and unusual spaces are printed as codes, and a document over 400 lines or 32,768 characters is refused. Look-alike letters are not marked, since other scripts are ordinary text.
- **The person's words reach the agents.** Sending a spec back needs a reason and answering intake needs an answer; both are appended to `owner-notes.md`, which wins over the issue.
- **The spine checks form, the person checks content.** Required sections, numbered acceptance criteria, and properties from medium risk on are checked in code before anyone is asked to read.

## Amendment: the build (slice 4.3)

- **The spine writes history, the builder writes files.** The builder never commits, so a branch holds only commits the spine made, and approved files go in exactly as approved.
- **Tests come from the spec** (replaced in slice 4.8, below)**.** Property tests are written by the spec writer and approved by a person before the builder starts, so the builder is not the author of the tests that judge it.
- **The gate sees only the commit.** It runs on a fresh detached checkout, which costs an install on every gate and removes the question of what else lay in the folder.
- **Weakened checks raise the risk, they do not fail the gate.** Some are legitimate; a high band brings every reviewer on the stronger model and a person decides at the merge.
- **A bad spec has a way back** from a stuck build, instead of only cancelling the job.

## Amendment: reviews (slice 4.4)

- `resume` after the last review round goes to build, not to review (ADR-0044).
- A document of the wrong form is asked for once more in the same stage before the stage fails.

## Amendment: publishing (slice 4.5)

- **Code host seam.** The spine publishes through `CodeHost` (default branch, whether it holds a commit, push, evidence status, pull request). GitHub is the first adapter, through the user's own `gh` and git. Every call can be repeated, so a run that was cut off at the pull request starts that stage over. An unreachable host is not a failed stage: the job stays at `pr` and `run` goes on.
- **The push uses no config of the project.** It runs from an empty temporary repository that borrows the project's objects, to an https address built from the checked `owner/name`, with one refspec and a lease. Hooks, `insteadOf` rules and credential helpers a stage could have planted take no part. The project's `origin` names the repository, read once before the person agrees to the run. Git asks `gh` for the sign-in; the spine never sees it. Considered: pushing from the project with overriding flags (git has no flag that switches off `insteadOf`).
- **`run` needs the host from the start.** A base commit the host does not have is refused before anything is paid for.
- **Back from the merge.** `spec.changes-requested` is also allowed while the pull request waits, and at the `pr` stage, also when it is active: the host may refuse the work for good.
- **A change found between two steps stops the job before the next step** (it used to be reported after it). From this slice a step can publish, so the comparison has to come first.

## Amendment: independent tests (slice 4.8, accepted by the owner, 2026-12-27)

This replaces "Tests come from the spec" of slice 4.3. There the spec writer wrote the property tests inside the spec, a person approved their code, and the builder wrote every other test itself.

- **A stage between the approval and the build.** A separate agent writes all tests from the issue and the spec, before the code exists; the builder makes them pass. Whoever writes the code no longer writes the tests that judge it.
- **The person approves words, not test code.** Criteria, properties and the interface stand in the spec in plain language. Nobody reads test code before the build any more; the tests reviewer does afterwards, and the person can at the merge.
- **The spec names the interface.** Tests written before the code need file names, signatures and visible behaviour, so the spec has a section for them.
- **Held by git, not by a request.** The spine takes the tests from their own commit into every commit of the build. Considered: a rule in the stage guard against edits (does not cover shell commands) and refusing a build that touched a test (pays for a new build to undo one line).
- **Independent the second time too.** Tests mended after a dispute or a review are written with the build out of sight. The worktree is put back to the tests, ignored build output included, and the writer gets only what was said about the tests. That is not a wall: the build's commits still exist in the repository, a dispute and a review speak of the code, and installed libraries stay. The prompt forbids looking for the commits, and nothing enforces it. So the pull request says the writer was not given the code, not that it could not see it.
- **One dispute, then a person.** Tests can be wrong. Without a way to say so the builder would burn its tries at the gate; with an open one the two agents could argue forever.
- **A weak test is the writer's.** Findings of the tests lens go to the test writer first, never to the builder.
- **What no test can show** is written down as `UNTESTABLE` with the reason, by the writer and again by the tests reviewer. It needs no finding, and the pull request tells the person to judge it.
- **Not promised.** That each new test fails before the build. The agent is asked to check it, the spine does not: a change of behaviour can leave some new tests passing, and running the project's checks twice would double the slowest step.
- **The issue meets a shell.** The test writer reads the issue's text and can run commands; before, no agent did both. It needs the issue to write tests from what was asked, and commands to see its tests fail and pass the project's linter, since nobody after it may mend them. What limits it: only issues a person with write access opened enter; the text is quoted as data; the stage guard refuses pushes, `gh` and the hosts of paid models; variables whose names say they hold a sign-in are taken out of the environment of every agent; the spine commits test files only; and the integrity check notices a change to git's settings, other branches, the jobs and a list of the person's settings. What does not: it runs with the user's rights and without a sandbox, like the builder. A shell command can read files the user can read, sign-in files of other tools included, and send them to a host that is not on the list. Someone who can open an issue in the repository, or whose text a writer copies into one, could try to talk it into that. Considered: no shell (a formatting mistake would then stop every build) and no issue (tests from the spec alone; the owner asked for both).

## More information

ADR-0041 (runner), ADR-0043 (standards pack), ADR-0044 (risk and evidence).
