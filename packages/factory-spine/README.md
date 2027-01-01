# factory-spine

The spine of the XYPE software factory (ADR-0042): each job's state machine, its `job.json`, the orchestrator that runs its stages, and the CLI `xype-factory`. Node 24 runs the TypeScript directly; there is no build step. Spec: [.claude/specs/factory-spine/spec.md](../../.claude/specs/factory-spine/spec.md).

## Public interface (`src/index.ts`)

| Export                                                                               | What                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Spine`                                                                              | `create(issue)`, `get(id)`, `list()`; `send(id, event)` for the spine's own events, `decide(id, event)` for a person's; each refuses the other's, and a refused event leaves the job as it was                                                                                                                                          |
| `JobStore`                                                                           | The storage seam; `FsJobStore` is the adapter, `MemoryJobStore` (in `src/testing/`) the fake; both pass `src/testing/job-store-contract.ts`                                                                                                                                                                                             |
| `FactoryEvent`, `actorOf`                                                            | Every event and who may send it (`spine` or `human`)                                                                                                                                                                                                                                                                                    |
| `Job`, `Stage`, `Status`, `RiskBand`                                                 | The job's shape; `job.json` is validated on every read                                                                                                                                                                                                                                                                                  |
| `ClaudeRunner`, `StageRun`, `StageResult`                                            | The runner seam (ADR-0041); `ClaudeProcessRunner` is the adapter, `FakeRunner` and `fake-claude.mjs` (in `src/testing/`) the fakes; both runners pass `src/testing/runner-contract.ts`. `onTool` hears which tools an agent uses on what, never contents                                                                                                                                                  |
| `Orchestrator`                                                                       | `run(id, signal)`: runs a job's stages until it waits for a person, needs one, ends, or its pull request waits for the merge; after the merge, the verify stage; spec: [orchestrator](../../.claude/specs/orchestrator/spec.md)                                                                                                         |
| `Worktrees`                                                                          | The job worktrees on `factory/<id>` and the base commit's overlay files; tested against real git in temporary repositories                                                                                                                                                                                                              |
| `JobFolder`                                                                          | The job's files next to `job.json` (outputs, base copy, prompts, `runs.jsonl`); no links                                                                                                                                                                                                                                                |
| `InboundSource`, `IssueSource`, `admitIssue`, `issueFile` | Where work comes from (ADR-0042, ADR-0065): an event points to something, the spine reads it. `GhIssueSource` is the GitHub adapter over `gh`, `MemoryIssueSource` and `fake-gh.mjs` (in `src/testing/`) the fakes; every adapter passes `src/testing/inbound-source-contract.ts`. `admitIssue` lets in only an open issue labelled `factory` and opened by someone who may start work there (GitHub: who can write to the repository) |
| `TicketSource` | Jira Cloud (ADR-0066): `JiraTicketSource` over `JiraApi`, with `FakeJira` in `src/testing/`. It only reads, vouches for no author, and is built with the person's own sign-in; `connect-jira`, `disconnect-jira`, `tickets` and `create ABC-12` use it ([runbook](../../docs/runbooks/jira.md)) |
| `TicketBoard` | What writes to a ticket (ADR-0067): `JiraBoard` over `JiraApi`. `TicketFollower` compares a job with its ticket after each command and sends the difference; `TicketMemory` keeps the mark by which it finds its own writing. `jira-sync` does it on request |
| `ReportSource` | What was reported and not let in: GitHub, Jira, and what a person added (`ReportStore`). `triage` lets an agent sort it, `reports` shows the list, `report` and `drop-report` add and delete one ([runbook](../../docs/runbooks/triage.md), ADR-0069) |
| `specToApprove`, `approveSpec`, `requestSpecChanges`, `answerIntake`, `needsAnswers` | The person's decisions that carry text (slice 4.2); the CLI uses them, and the Factory panel through it. An approval holds only for the text that was shown                                                                                                                                                                             |
| `CodeHost`, `EVIDENCE_CHECK`                                                         | Publishing the work (slice 4.5): `GhCodeHost` is the GitHub adapter over `gh` and git, `MemoryCodeHost` and `fake-gh.mjs` the fakes; both pass `src/testing/code-host-contract.ts`                                                                                                                                                      |
| `BrowserChecker`, `recordMerge`, `finishUnverified`                                  | Checking merged work in a browser (ADR-0052): `PlaywrightChecker` is the adapter, `FakeBrowserChecker` the fake; both pass `src/testing/browser-checker-contract.ts`. Record a merge with `recordMerge`, which also ends the job of a project without an address                                                                        |
| `TestAccountStore`                                                                   | The account the browser checks sign in with (ADR-0056): `WindowsAccountStore` is the adapter for the Credential Manager, `MemoryAccountStore` the fake; both pass `src/testing/account-store-contract.ts`                                                                                                                               |
| `ProposalHost`                                                                       | Where the proposals of the explorer and the retro go (ADR-0052, ADR-0057): `GhProposalHost` is the GitHub adapter, `MemoryProposalHost` and `fake-gh.mjs` the fakes; both pass `src/testing/proposal-host-contract.ts`                                                                                                                  |
| `ClaudeModels`                                                                       | Which models the user's `claude` has; `ClaudeCliModels` is the adapter, `FakeClaudeModels` the fake; both pass the contract in `src/claude-models.test.ts`                                                                                                                                                                              |
| `ClaudeAuth`, `findClaude`, `assertSubscription`                                     | Finding the user's `claude` and its sign-in method; `ClaudeCliAuth` is the adapter, `FakeClaudeAuth` the fake; both pass `src/testing/auth-contract.ts`                                                                                                                                                                                 |
| `runCli`, `realWiring`, `FactoryWiring`                                              | The command line as a function: the Factory panel gives it the IDE's dialogs as `confirm` and `ask` (ADR-0050)                                                                                                                                                                                                                          |
| `activityLines`, `ACTIVITY_FILE`, `PANEL_WORD` | What the last run of a job did, and the word with which the panel starts the command line over a channel (ADR-0060) |
| `jobSummary`, `jobDetails`, `jobChanges`, `fileAt`                                   | A job as a person sees it, from its files and git; they change nothing                                                                                                                                                                                                                                                                  |
| `JobObserver`, `EventSink`                                                           | Reporting to the hub (ADR-0053): `Spine` tells the observer after each change; `HubEventSink` is the adapter, `MemoryEventSink` and `FakeHub` (in `src/testing/`) the fakes; both sinks pass `src/testing/event-sink-contract.ts`                                                                                                       |
| `TicketNews` | Which tickets a webhook told the hub of (ADR-0068): `HubTicketNews` over the `HubClient` it shares with the sink, `MemoryTicketNews` the fake; both pass `ticket-news.test.ts`. A hint only adds a look at Jira |
| `Clock`, `systemClock`                                                               | The time seam                                                                                                                                                                                                                                                                                                                           |
| `FactoryError` and subclasses                                                        | Every refusal is typed                                                                                                                                                                                                                                                                                                                  |

## Files

`<project>/.factory/jobs/<id>/job.json` (git-ignored; at most 256 KiB, unknown fields refused). `.factory`, `jobs` and each job folder must be real folders and `job.json` a real file; a link is refused, never followed. Writes go to a new, uniquely named temporary file, then a rename (retried briefly when Windows holds the file); a job is validated before it is written. `job.lock` is held during each change; if a crash leaves it behind, the error names it and a person removes it. One broken job file makes `list` fail with its path, so it is fixed rather than hidden.

## CLI

```bash
node packages/factory-spine/src/cli.ts setup --root <project>
node packages/factory-spine/src/cli.ts init --root <project>
node packages/factory-spine/src/cli.ts create 42 --root <project>
node packages/factory-spine/src/cli.ts list --root <project>
node packages/factory-spine/src/cli.ts scores --root <project>
node packages/factory-spine/src/cli.ts retro --root <project>
node packages/factory-spine/src/cli.ts auth
node packages/factory-spine/src/cli.ts login
node packages/factory-spine/src/cli.ts models --root <project>
node packages/factory-spine/src/cli.ts set-model build=claude-opus-5-6 --root <project>
node packages/factory-spine/src/cli.ts run issue-42 --root <project>
node packages/factory-spine/src/cli.ts watch --root <project>
node packages/factory-spine/src/cli.ts hub --root <project>
```

`create <n>` reads GitHub issue `<n>` through `gh` (found by absolute path; the repository comes from the project's `origin` on github.com) and starts a job only if the issue is open, labelled `factory`, and opened by someone with write access. It writes the title and body once into `issue.md`, between two marker lines with a random nonce; later edits on GitHub never reach the job. `watch` asks once, then polls every 60 s for new `factory` issues and runs each new job up to spec approval, one at a time, at most five per session; a refused issue is reported and skipped, and any run error ends the watch ([runbook](../../docs/runbooks/watch.md)).

`run` checks the integrity of the shared git folder, other refs and the job folder around every step, and runs git without hooks. It needs a person, at an interactive terminal or in the IDE's dialogs, `claude` signed in with a Claude subscription (`claude.ai`), and a committed `.factory/` overlay; it shows the models and caps and asks before anything runs. Ctrl+C stops the running stage and cleans up, which can take a minute; `run` again continues. Worktrees go to `XYPE_HOME` (default `~/.xype`); `claude` is found without configuration (`XYPE_CLAUDE_PATH` overrides). The base commit must be on GitHub's default branch, which `run` checks before anything is paid for. After risk it pushes the reviewed files as one commit to `factory/<id>`, sets the status `factory/evidence` on it and opens a pull request with the evidence; if GitHub cannot be reached, the job stays at `pr` and `run` continues. `merge` merges that pull request after a yes, only at the commit the evidence covers; `mark-merged` records a merge made on GitHub, only once GitHub says so.

After the merge `run` checks the spec's acceptance criteria in an installed browser at the address of the config's `verify` block; without one `mark-merged` ends the job as skipped. `finish-unverified` closes merged work whose criteria are not all proven ([runbook](../../docs/runbooks/verify.md), [spec](../../.claude/specs/verifier/spec.md)).

`check-preview` runs the same checks before the merge, where the pull request is deployed (`verify.preview`), and only for the commit that would be merged; `merge` and the panel say what came out. `save-test-account` keeps an account for pages behind a sign-in, `forget-test-account` deletes it ([runbook](../../docs/runbooks/verify.md), [spec](../../.claude/specs/preview-check/spec.md)).

`explore` looks for problems at the same address and proposes the reproduced ones as issues without the label `factory`; it asks before it spends and before it creates any. `explore-unattended` does it without questions once a person allowed it with `allow-unattended-explore` ([runbook](../../docs/runbooks/explore.md), [spec](../../.claude/specs/explorer/spec.md)).

`setup` gets any project on github.com ready for its first job and says what is missing ([runbook](../../docs/runbooks/new-project.md)): it proposes `checks.sh` and the closed box from the project's manifests or takes what a person types, and tries them in that box. `run` and `watch` refuse a project whose `checks.sh` is still the template. In the IDE it runs behind the panel like a job (ADR-0062); `projectNeeds` gives a view the same list of what is missing, and `github-login` signs in to GitHub through `gh`, with a short code for its page.

`models` shows the model each step uses and the models your Claude Code has. `set-model <step>=<model>`, or `all=<model>`, chooses another for this person and project, from the next run on; `=default` goes back to the project's. The choices are in `<XYPE_HOME>/models/` ([ADR-0043](../../docs/adr/0043-standards-pack.md)).

A job has limits over all its runs (the config's `job` block: turns, estimated cost, minutes, corrections). At one of them it needs a person: for turns, cost and minutes `allow-more` shows what was used and allows as much once more; after the last correction `resume` runs the checks again and the count of corrections starts anew. `check-again` repeats failed checks before another build is paid for ([ADR-0061](../../docs/adr/0061-limits-of-a-job.md)).

`scores` prints how well the factory works on the project, counted from its jobs' records; it reads only ([spec](../../.claude/specs/measurement/spec.md)).

`retro` lets an agent read the jobs behind repeated trouble and proposes changes to `.factory/` as issues; it needs the config's `retro` block, asks before it spends and before each issue, and spends nothing when no trouble repeats ([runbook](../../docs/runbooks/retro.md)).

`init` writes the project's `.factory/` overlay from the pack (`config.json`, `checks.sh`, `install.sh`, `box.Dockerfile`, `box.json`, `deep-checks.sh`, `risk.json`, `README.md`) and adds `.factory/jobs/` to `.gitignore`; it refuses, writing nothing, when an overlay file exists or a path is a link. `parseFactoryConfig` validates `config.json`.

`approve-spec` shows the spec (invisible characters as codes) and asks; `request-spec-changes` asks what should change; `resume` after intake's questions asks for the answers. The words, finished with a line that holds only a dot, go to `owner-notes.md` in the job folder.

`approve-spec`, `request-spec-changes`, `merge`, `mark-merged`, `finish-unverified`, `check-preview`, `save-test-account`, `forget-test-account`, `connect-jira`, `disconnect-jira`, `jira-sync`, `create` for a Jira ticket, `set-model`, `recover`, `allow-more`, `check-again`, `resume` and `cancel` are human decisions and run only at an interactive terminal or behind the panel's dialogs. That check catches mistakes; it is not a security boundary, because a pseudo-terminal fakes it and an agent with file access could edit `job.json`. Every stage run carries the pack's stage guard, which refuses writes to `.factory/` and every shell; what agents run, runs in the box.

`hub` shows whether jobs are reported to the hub and sends the events that wait. Reporting is off until `XYPE_HUB_URL`, `XYPE_HUB_CLIENT_ID` and `XYPE_HUB_CLIENT_SECRET` are set, and no job waits for it, fails or changes because of it ([runbook](../../docs/runbooks/hub-events.md)).

Exit codes: 0 ok, 1 refused or invalid, 2 usage. An unexpected system error (disk full, no access) prints its stack and also exits 1.

The `bin` entry points at TypeScript, which Node runs only outside `node_modules`; it works as a workspace link. The IDE ships it bundled inside `xype-ai` (ADR-0050).

## Runner

`ClaudeProcessRunner` needs an explicit executable: `{ file, args }` with an absolute `file`. A `.cmd` or `.bat` launcher is refused (it needs a shell); point it at a native `claude` or at `node` plus the package's entry script. It drops every `ANTHROPIC_*`, `CLAUDE_CODE_USE_*` and `AWS_BEARER_TOKEN_BEDROCK` variable, and the code-host credentials `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN`, from the child's environment and stops a session unless its init message reports `apiKeySource: "none"`. Output lines over 1 MiB are dropped unread. Stage runs never pass `--bare`, and always carry the pack's stage guard (`--restricted`, the pack's `--settings`, `--strict-mcp-config` and the fixed deny rules), so a worktree's own Claude Code settings should not apply (pending the owner's check, [runbook](../../docs/runbooks/stage-guard-check.md)). `cwd` must be absolute; the guard confines file tools to it. Spec: [.claude/specs/factory-spine/runner.md](../../.claude/specs/factory-spine/runner.md).

Aborting a run ends the whole process tree (`taskkill /T` on Windows, the process group elsewhere, then `SIGKILL` after a grace period). A run also ends a few seconds after `claude` exits even if a leftover child holds its output open; everything it started is then ended (`process-group.ts`: the process group on POSIX, a job object on Windows).

## The box

Agents' commands and the checks run only in closed Docker containers ([ADR-0058](../../docs/adr/0058-closed-box.md), [spec](../../.claude/specs/isolation/spec.md)). `Boxes` is the seam: `DockerBoxes`, or `FakeBoxes` in tests. `box/server.ts` is a program of its own that Claude Code starts next to an agent. The tests with a real Docker are apart from `npm test`:

```bash
npm run test:box -w packages/factory-spine
```

## Gate and risk

`BoxGate` runs the base commit's `checks.sh` on the job's commit in a new box, after `install.sh`, with `XYPE_BASE_SHA` and `XYPE_RULE_BAND`; only exit 0 within the timeout passes, and a failed install fails the gate with its log. `GateRunner` is the seam; `FakeGate` passes the same contract.

`parseRiskRules` validates `.factory/risk.json`; `ruleBand(paths, rules)` gives the highest band of any matching rule and the rule names that set it. `gate.passed` carries that band and the job keeps the highest as `ruleBand`; `risk.assessed` cannot go below it. Spec: [.claude/specs/factory-spine/gate-risk.md](../../.claude/specs/factory-spine/gate-risk.md).

## Tests

```bash
npm test -w factory-spine
```
