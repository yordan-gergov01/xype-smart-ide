# XYPE Factory

XYPE Factory is a desktop IDE (a fork of Code-OSS) with a software factory built in. A GitHub issue goes through intake, a spec, tests, a build, the project's own checks, review and a risk assessment to a pull request that carries the evidence. The open-ended work of each step is done by the developer's own, unmodified Claude Code; the order of the steps, the state and every limit are ordinary code. A person approves the spec and merges, always.

It works on any project whose repository is on github.com and whose checks run in a Linux container without a network. A separate server, the **hub**, collects metadata of a team's jobs for a dashboard. No job needs it.

This file describes what is in the repository today. What is planned stands only under [Roadmap](#roadmap), what does not work under [Known limitations](#known-limitations).

**Contents:** [Architecture](#architecture) · [Repository](#repository) · [Life of a job](#life-of-a-job) · [Agents](#agents) · [Security model](#security-model) · [Checks, review and risk](#checks-review-and-risk) · [A project's overlay](#a-projects-overlay) · [Configuration](#configuration) · [Supported technologies and integrations](#supported-technologies-and-integrations) · [Hub, dashboard and observability](#hub-dashboard-and-observability) · [Platforms](#platforms) · [Install and use](#install-and-use) · [Development](#development) · [CI](#ci) · [Troubleshooting](#troubleshooting) · [Known limitations](#known-limitations) · [Roadmap](#roadmap) · [Documentation](#documentation)

## Architecture

```mermaid
flowchart TB
  subgraph machine["The developer's machine"]
    ide["XYPE Factory (Code-OSS fork)<br/>xype-home · xype-ai"]
    spine["factory-spine<br/>state machine, orchestrator, CLI"]
    pack["factory-pack<br/>agents, stage guard, risk rules"]
    claude["claude -p<br/>one process per agent run"]
    box["Closed Docker box<br/>agents' commands, checks.sh"]
    files[(".factory/jobs/&lt;id&gt;/<br/>job.json, spec, reviews, logs")]
    ide -->|the spine's own commands| spine
    spine --> pack
    spine -->|prompt files, limits, guard| claude
    claude -->|named commands only| box
    spine -->|gate| box
    spine --> files
    ide -->|reads| files
  end
  claude --> anthropic["Anthropic<br/>(the developer's account)"]
  spine -->|gh, git push| github["GitHub<br/>issues, pull requests"]
  spine -.->|metadata, optional| hub["Hub<br/>FastAPI, Postgres, Redis"]
  hub --> dashboard["Dashboard<br/>browser or IDE tab"]
```

| Part | Responsibility | Never |
|---|---|---|
| **Factory Spine** (`packages/factory-spine`) | Owns `job.json` and every transition, starts agents, runs the gate, computes the risk floor, pushes, opens the pull request | Decides by asking a model |
| **Factory Pack** (`packages/factory-pack`) | Prompts and tool lists of the agents, the stage guard, the floor of risk rules, the templates of a project's overlay | Holds state |
| **Agents** (Claude Code) | The open-ended work of one stage; return one file of a checked form | Change state, push, merge, approve, lower a risk band |
| **Hub** (`server/`) | Stores and serves metadata of jobs | Holds code, file names, specs, reviews or prompts; is needed for a job |

Two properties follow from this split:

- **Control flow is code.** An agent's answer is data. The spine parses it, refuses a wrong form, and turns it into one of a closed set of events ([ADR-0042](docs/adr/0042-factory-spine.md)).
- **Outside dependencies are behind interfaces.** The runner, the issue source, the code host, the gate, the browser checker and the hub's stores each have a real adapter, a fake and one contract test suite that both pass; git is tested for real. Adapters are wired only in the composition roots (`cli-wiring.ts`, `server/backend/main.py`, `admin_cli.py`). Tests therefore never start a real `claude`.

## Repository

| Path | What |
|---|---|
| [`packages/factory-spine/`](packages/factory-spine/README.md) | The spine and its CLI `xype-factory`. Node runs the TypeScript directly; there is no build step |
| [`packages/factory-pack/`](packages/factory-pack/README.md) | Agents, stage guard, risk rules, overlay templates |
| [`packages/config/`](packages/config/README.md) | The limits, times, sizes, images and addresses of the TypeScript code that may be changed, in one file |
| [`packages/design-tokens/`](packages/design-tokens/README.md) | Colours, fonts and the mark |
| [`clients/xype-ai/`](clients/xype-ai/README.md) | IDE extension: the Factory panel, and the dashboard in a tab |
| [`clients/xype-home/`](clients/xype-home/README.md) | IDE extension: themes, home page, default settings |
| [`clients/webview-ui/`](clients/webview-ui/README.md) | The dashboard: React, TypeScript, Vite |
| [`server/`](server/README.md) | The hub: `backend/` (`api` → `services` → `dal`), `common_lib/`, Alembic migrations, tests |
| [`fork/`](fork/README.md) | The pinned Code-OSS release, our patches, the product overlay, packaging scripts |
| `deploy/` | docker compose of the hub, edge proxy, Prometheus, Grafana, OpenTelemetry collector |
| `tools/` | Repository checks: sizes, commit messages, paid-API guards |
| `.factory/` | This repository's own overlay: the factory can work on itself |
| `docs/`, `.claude/specs/` | Brief, plan, ADRs, interfaces, runbooks; one spec per feature |

## Life of a job

A job is `<project>/.factory/jobs/issue-<n>/`, or `jira-<key>/` for a Jira ticket. Its `job.json` holds a stage, a status and the history of events:

```ts
// packages/factory-spine/src/job.ts (shortened)
type Stage = 'intake' | 'spec' | 'spec-approval' | 'tests' | 'build' | 'gate'
           | 'review' | 'risk' | 'pr' | 'merge' | 'verify';
type Status = 'active' | 'waiting-human' | 'needs-human' | 'done' | 'rejected';
interface Job {
  id: string; issue: number | string;  // 74 on GitHub, 'ABC-12' in Jira
  stage: Stage; status: Status;
  reviewRound: number;
  ruleBand: 'low' | 'medium' | 'high' | null;  // from the rules; never drops
  riskBand: 'low' | 'medium' | 'high' | null;  // final; never below ruleBand
  history: readonly { at: string; event: string; actor: 'spine' | 'human'; from: Stage; to: Stage; status: Status }[];
}
```

```mermaid
stateDiagram-v2
  [*] --> intake
  intake --> spec: intake.accepted
  intake --> [*]: intake.rejected
  spec --> approval: spec.written
  approval --> tests: spec.approved (person)
  approval --> spec: spec.changes-requested (person)
  tests --> build: tests.written
  build --> gate: build.done
  build --> tests: build.disputed (once per approved spec)
  gate --> review: gate.passed
  gate --> build: gate.failed
  review --> risk: review.passed
  review --> build: review.changes
  review --> tests: review.tests-weak
  risk --> pr: risk.assessed
  pr --> merge: pr.opened
  merge --> verify: merge.done (person)
  merge --> spec: spec.changes-requested (person)
  verify --> [*]: passed, skipped or waived
  state "spec-approval" as approval
```

`applyEvent(job, event, by, now)` in [`transitions.ts`](packages/factory-spine/src/transitions.ts) is the only way from one state to the next. A person can also send the spec back from a stage after its approval that needs a person. It is pure, knows for each event who may send it (`spine` or `human`), and throws `TransitionRefusedError` for anything else. Property tests run random event sequences against it.

| Situation | What happens |
|---|---|
| A stage fails, or intake has questions | `needs-human`; `resume` goes on |
| Findings still stand after the second review round | `needs-human` |
| The builder disputes the tests a second time | `needs-human` |
| The job used up its turns, estimated cost or minutes | `needs-human`; only a person raises the limit (`allow-more`) |
| The checks time out, fail in the same way as before the last build, or still fail after `max_corrections` builds | `needs-human`; `resume` runs the checks again |
| An agent repeats the same tool call 8 times with nothing new written | The run is stopped |
| A run is cut off (crash, power) | `recover` makes the job ready again |

Each job works in its own git worktree on the branch `factory/<job id>`, under `~/.xype` (or `XYPE_HOME`), from a base commit that must be on GitHub's default branch. The overlay is read from that base commit, so a build cannot change `checks.sh`, the box or the risk rules. It can change what they call, such as package scripts, linter settings and tests; that raises the risk band instead.

### Orchestration

`Orchestrator.run(id, signal)` runs the current stage's step, sends its event, and repeats until the job waits for a person, needs one or ends. Around each step it compares hashes of git's hooks, config and HEAD, the other refs, all job folders, the pack and the user's Claude Code and git settings. On a change it did not make it holds the job until a person has looked. In the IDE a run is a program of its own behind the panel, so it needs no terminal ([ADR-0060](docs/adr/0060-runs-without-a-terminal.md)); on a command line it asks in an interactive terminal.

## Agents

Every agent run is one `claude -p` process with a prompt, a list of allowed tools, a model, a turn limit and a cost limit. Its contract: read the inputs in `.xype-in/`, write one named file into `.xype-out/`. The spine checks the form of that file (first line, required sections, numbered items) before anything depends on it; only the builder's notes are free text.

| Agent | Stage | Writes | Can edit code |
|---|---|---|---|
| `intake` | intake | `intake.md`: accept, questions or reject | no |
| `spec-writer` | spec | `spec.md`: numbered criteria (`C1`) and properties (`P1`) | no |
| `test-writer` | tests | tests, `tests.md` | test files only |
| `builder` | build | code, `build.md` | yes, but not the test writer's files |
| `reviewer-code`, `-tests`, `-security`, `-ux` | review | `review-<lens>.md` | no |
| `refuter` | review | `refute.md`: tries to refute each finding | no |
| `risk-assessor` | risk | `risk.md` | no |
| `verifier` | verify | `checks.json`: browser checks as data; the spine's program runs them | no |
| `explorer` | outside jobs | proposed issues from a look at the test deployment | no |
| `retro` | outside jobs | proposed changes to `.factory/` from past jobs | no |
| `triage` | outside jobs | a list of new reports: kind, real or not, duplicates, security | no |

The definitions are typed in [`agents.ts`](packages/factory-pack/src/agents.ts), the prompts are in [`src/agents/`](packages/factory-pack/src/agents). A project can add text to a prompt with `.factory/agents/<agent>.md`; it cannot replace one. The agents of a job read the project's own documentation first (README, `CLAUDE.md`, contributing rules, ADRs).

## Security model

Code and issue text can be hostile, and an agent can be misled by them. The design limits what a misled agent can reach.

| Layer | Rule | Where |
|---|---|---|
| Entry | Only an open issue with the label `factory`, opened by someone with write access. Its text is saved once, between markers with a random nonce, and reaches agents as quoted data. A Jira ticket enters only after a person has read its text and said yes | `issues.ts`, `inbound.ts` |
| Tools | No agent has a shell, the web or subagents. File tools stay inside the worktree and never open `.env` files. They cannot write `.factory/`, `.git/`, `.mcp.json`, or Claude Code's settings and hooks. A tool the guard does not know is refused | `stage-guard-policy.mjs` |
| Commands | The test writer and the builder run commands only in the box, and only by name | `box/server.ts`, `.factory/box.json` |
| Decisions | Approving a spec or sending it back, merging, raising limits, resuming and cancelling are events only a person may send | `transitions.ts` |
| Publishing | The spine pushes, never an agent. The branch gets one commit with the reviewed files, after a check for text shaped like a sign-in | `push.ts`, `leaks.ts` |
| Claude account | The spine starts the user's `claude` and never reads its credentials. It removes API keys, provider variables and GitHub tokens from the environment, and stops a session that does not run on the subscription | `claude-process-runner.ts` |
| Data | The hub's API refuses unknown fields and free text; the database checks them again | [privacy.md](docs/privacy.md) |

That a decision needs a person is enforced for the code paths of the spine. It is no barrier against another program with the user's own rights, which could edit `job.json` itself.

### The closed box

Docker is required: without it no job starts ([ADR-0058](docs/adr/0058-closed-box.md)). A container is started with `--network=none`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `--read-only`, limits on memory and processes, and no mount of the host. The project goes in as git objects of two commits, without history, remotes or settings. Files that a command changed come back only if every one of them passes the rules for an agent's own edit.

Only `install.sh`, and commands marked `"network": true`, get a network. It leads to a proxy that reaches the hosts named in `box.json` and nothing else. The image itself is built from the base commit's `box.Dockerfile` with Docker's normal network.

### The allowlist of commands

An agent asks for a command by name and may add words only where the project allows it:

```json
{
  "commands": {
    "test": {
      "run": "npx --no-install vitest run",
      "dir": "packages/factory-spine",
      "args": true,
      "about": "FILE...: runs these test files of the spine, such as src/risk.test.ts"
    }
  },
  "hosts": ["registry.npmjs.org"]
}
```

Every box also has `list`, `show`, `search`, `remove`, `move` and `install`. There is no way to pass a shell line.

## Checks, review and risk

**The gate** runs the base commit's `install.sh` and `checks.sh` on the job's commit in a new box. Only exit code 0 within the timeout passes; no agent's claim counts. A failure goes back to the builder with the log, until one of the stops [above](#life-of-a-job). When the rules put the change in the medium or high band, `deep-checks.sh` runs too, if the project has filled it in; if not, the pull request says so.

**The risk band** starts with rules, not with a model. The highest of these wins:

1. A path rule of the pack or of `.factory/risk.json`. High, for example: auth and secrets, migrations and schemas, CI and infrastructure, AI prompts, `.factory/`. Medium: dependency manifests, and files that configure checks. A project can add rules, never lower the pack's.
2. Reach: a changed file that ten or more other files use is medium at least, by the imports before the change (JavaScript, TypeScript and Python only).
3. Escape hatches in added lines (switched-off type checks or tests, for example), or an existing test the builder changed: high.

**Review** uses more lenses on a higher band:

| Band | Lenses |
|---|---|
| low | code, tests |
| medium | code, tests, security; UX when a screen changed |
| high | code, tests, security, UX, with the stronger model |

If a reviewer raised a blocker or a major finding, the **refuter** tries to refute the findings. What stands goes back: a weak test to the test writer, everything else to the builder. After the second round of reviews a person decides. Minor findings are only recorded. A security finding that one agent raised and another rejected stays visible to the person on the medium and high band, and makes the final band high.

**The risk assessor** reads the change last and may only raise the band. The pull request then says what was checked, what was not, and what is taken without proof. The spine sets the status `factory/evidence` on the published commit, which holds exactly the reviewed files. It blocks a merge only where the project's own rules on GitHub require it. After the merge, or before it on a preview deployment, the acceptance criteria can be checked in an installed browser ([runbook](docs/runbooks/verify.md)).

These are tests and judgments, not proofs, and the pull request says so.

## A project's overlay

`setup` writes a folder `.factory/` that the project commits. Together with the pack it is the project's profile:

| File | Decides |
|---|---|
| `config.json` | Models and limits per stage, limits of a whole job, and the optional blocks `verify`, `explore`, `retro` and `triage` |
| `checks.sh` | What "correct" means here. It fails until it is filled in |
| `install.sh` | How libraries get into the box; the only script that reaches the registries |
| `box.Dockerfile` | The image: the tools of the project |
| `box.json` | The commands agents may run, and the registries |
| `deep-checks.sh` | Slow checks for the medium and high band |
| `risk.json` | More risk rules |
| `agents/<agent>.md` | Text added to an agent's prompt (optional) |

`setup` reads the project's manifests, proposes the commands, asks a person, and offers to try them in the box.

## Configuration

Each value has one place. Only the model of a step can be set in two, and then the person's choice wins over the project's. From the narrowest scope to the widest:

| Scope | Where | Example |
|---|---|---|
| A person, for one project | `~/.xype/models/`, set with `set-model` | another model for `build` |
| A project | `.factory/config.json` on the base commit | `stages.build.max_turns` |
| An installation | Environment: `XYPE_HOME`, `XYPE_CLAUDE_PATH`, `XYPE_HUB_URL`, `XYPE_HUB_CLIENT_ID`, `XYPE_HUB_CLIENT_SECRET`, `XYPE_HUB_CA_FILE`; for the hub [`deploy/env/.env.example`](deploy/env/.env.example) | where the hub is |
| The IDE | Settings `xype.hub.url` and `xype.hub.caFile` | the dashboard's address |
| The product | [`packages/config/src/`](packages/config/src/index.ts), [`server/common_lib/tuning.py`](server/common_lib/tuning.py) | highest limit a project may set |

Rules of security (the stage guard, the fixed deny list, the pack's risk rules) are not settings.

## Supported technologies and integrations

[`toolchains.ts`](packages/factory-spine/src/toolchains.ts) is the list of technology adapters. Each one recognises a manifest and proposes how to install and check:

| Adapter | Recognised by | Proposes |
|---|---|---|
| Node.js | `package.json` | npm, pnpm, yarn or bun; the scripts `lint`, `typecheck`, `build`, `test` that exist |
| Python | `pyproject.toml`, `requirements.txt`, `setup.py` | pip, uv or Poetry; ruff, mypy, pytest or Django tests when set up |
| Go | `go.mod` | `go vet`, `go test` |
| Rust | `Cargo.toml` | `cargo test` |
| .NET | solution or test project | `dotnet test` |
| Java, Kotlin | Maven, Gradle | `verify`, `check` |
| PHP | `composer.json` | `lint` and `test` scripts, PHPUnit |
| Ruby | `Gemfile` | RuboCop, RSpec, `rake test` |
| anything else | a Makefile's `check` or `test`, or what a person types | |

The adapters are tested on sample manifests. Full jobs on projects of every kind have not been run.

| Integration | State |
|---|---|
| GitHub issues, pull requests, statuses | through the user's own `gh`, github.com only |
| Claude Code | the user's installed binary and subscription |
| Docker | Engine 28 or newer |
| Microsoft Edge, Google Chrome, Chromium | for the browser checks |
| Open VSX | the IDE's extension gallery |
| Jira Cloud | with each person's own account and API token ([how](docs/runbooks/jira.md)); jobs start from tickets, and with the person's yes a ticket shows its job: status, one comment, pull request, evidence. Not tried with a real Jira yet |
| Slack, Sentry, GitLab, Jira Server | none |

## Hub, dashboard and observability

With `XYPE_HUB_URL`, a client id and a client secret in the environment, the spine reports each transition, agent run, check, verdict and trouble as an event. Events wait in a local outbox and are sent in the background; a hub that is down holds up no job. The hub keeps them in a ledger, so repeats and disorder do not matter ([ADR-0047](docs/adr/0047-event-api-and-run-store.md)).

| View | Shows |
|---|---|
| Board | open jobs by stage, live |
| Spending | estimated cost by model, stage and day |
| Cycle time | working and waiting time per stage, up to the merge |
| Evaluation | how agents, checks and reviews did in the jobs that ended: filters, the period before, weeks, signs of where a poor result may come from |
| System | what went wrong around the agents, and what waits |
| Jobs, Job | the jobs behind a number, and what is known of one |

A value that was not measured is shown as unknown, not as zero. Costs are Claude Code's own estimates, not invoices. The definition of every number is in [interfaces.md](docs/interfaces.md).

The hub writes structured JSON logs with metadata only, exposes Prometheus metrics, and exports OpenTelemetry traces when an endpoint is set. The profile `observability` of the compose file adds Prometheus, Grafana and the collector.

## Platforms

| | Windows x64 | Linux | macOS |
|---|---|---|---|
| The IDE and its installer | yes | no | no |
| The spine from a checkout | yes; its tests run on developers' machines, not in CI | CI runs its tests and the tests of the box | not tested |
| The test account for browser checks | yes (Credential Manager) | no | no |
| The hub | Docker Desktop | CI runs its tests | not tested |

Without the IDE the spine is used from a terminal. No job with a real `claude` has been run on Linux.

## Install and use

You need Windows x64, [Claude Code](https://code.claude.com/docs/en/setup) with a Claude subscription, [Docker Desktop](https://docs.docker.com/desktop/), Git and the [GitHub CLI](https://cli.github.com).

There is no public release. The workflow `ide-installer` builds the installer; [ide-build.md](docs/runbooks/ide-build.md) says how to start it, check the hash and install. The installer is not signed, so Windows warns.

Then, for each project ([new-project.md](docs/runbooks/new-project.md)):

1. Open its folder in XYPE Factory and choose *Factory* > *Set Up Factory*.
2. Read the commands it found, let it try them, then commit `.factory/` and `.gitignore` and push them to the default branch.
3. Label an issue `factory`, choose *New Job from Issue*, and answer when the job asks.

The same from a terminal, in a checkout of this repository:

```bash
node packages/factory-spine/src/cli.ts setup --root <project>
node packages/factory-spine/src/cli.ts create 42 --root <project>
node packages/factory-spine/src/cli.ts run issue-42 --root <project>
node packages/factory-spine/src/cli.ts approve-spec issue-42 --root <project>
node packages/factory-spine/src/cli.ts run issue-42 --root <project>
node packages/factory-spine/src/cli.ts merge issue-42 --root <project>
```

`run` shows the models and limits and asks before it uses your Claude plan. Without a command the program lists all of them.

## Development

You need Node 24 (`.nvmrc`), Python 3.12, Docker and `pre-commit`.

```bash
npm ci
pre-commit install
```

For the hub, in `server/` (Windows; [server/README.md](server/README.md) has the lines for Linux):

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install --require-hashes -r requirements/dev.txt
.venv\Scripts\python.exe -m pip install -e . --no-deps
```

### Build

```bash
npm run build
```

builds the two extensions and the dashboard. The spine and the pack need no build. `F5` in VS Code starts an Extension Development Host with `xype-ai`. The IDE itself is built only by its workflow, because it compiles Code-OSS.

### Test

```bash
npm run check
python tools/server_tool.py pytest --cov
python tools/server_tool.py ruff check .
python tools/server_tool.py mypy
python tools/server_tool.py lint-imports
```

`npm run check` is formatting, lint, types, build, tests and duplication. On Windows the spine's tests take far longer than on Linux, up to half an hour on a small machine, because they start many programs. With Docker running there are also:

```bash
npm run test:box -w packages/factory-spine
python tools/server_tool.py pytest -m integration
```

Tests never start a real `claude` or call a model. Guards in both test runners refuse every connection of the test process to another machine ([ADR-0012](docs/adr/0012-paid-api-guard.md)). The two suites with Docker do download images and packages, and the box's tests reach the npm registry through its proxy. The spine is tested end to end with a fake `claude`, a fake `gh` and real git.

The hub on your machine: [local-dev.md](docs/runbooks/local-dev.md).

### Rules

Files have at most 500 lines, functions 50 lines and a complexity of 10; the limits are checked. Commits follow Conventional Commits. A decision that is hard to reverse gets an ADR. The rules for people and agents are in [`.claude/rules/`](.claude/rules).

## CI

| Workflow | When | What |
|---|---|---|
| `ci` | every pull request and push to `master`; weekly dependency scan | the checks above, integration tests, the real box, commit messages, secret scan, workflow lint, dependency scan, SBOM on `master`. All on Linux. On a pull request the tests of the hub and of the box, and the dependency scan, run only when files they depend on changed. `ci-ok` is the one required check |
| `deep-checks` | weekly, by hand | mutation testing (Stryker, mutmut), CrossHair, semgrep |
| `ide-installer` | by hand | builds the installer, installs it on a second machine over the old name, starts it, checks the extensions, updates and removes it |

There is no continuous deployment: nothing is released or deployed by a workflow. For a pull request of the factory itself, `ci` also requires the status `factory/evidence` on its head commit.

## Troubleshooting

| Symptom | Do |
|---|---|
| `Docker does not run` | Start Docker Desktop and wait until it says that it is running |
| The checks fail before any change | Run setup again; the log names the command. Fix the project or `.factory/checks.sh` |
| A check cannot reach the internet | Intended. Move the download to `install.sh` and name its host in `box.json` |
| `... not found` in a log of the box | Add the tool to `.factory/box.Dockerfile` |
| A job stays at `needs-human` | Its page in the panel says why and offers the next step; without the panel read `.factory/jobs/<id>/last-problem.md` |
| A job is held after an unexpected change | Something changed git's settings, another job or the program during a step. Look at the files it names, then delete the `integrity-hold.txt` it names |
| A run was cut off | `recover <id>`, or *Recover* on the job's page |
| The dashboard cannot reach the hub, certificates | [local-dev.md](docs/runbooks/local-dev.md#troubleshooting) |

More: [new-project.md](docs/runbooks/new-project.md), [factory-panel.md](docs/runbooks/factory-panel.md).

## Known limitations

- **Not yet proven on real work.** The parts are tested with fakes; a run with a real `claude` has reached the build, but a complete job from issue to merge is not recorded yet.
- **The stage guard rests partly on undocumented behaviour of Claude Code**, until the [check with the real program](docs/runbooks/stage-guard-check.md) is done.
- **One running job per project.** A second run is refused while one runs, because each run watches the project's git folder and all its job folders. `parallel_jobs` and `review_rounds` in `config.json` are validated but have no effect yet; the rounds are always two.
- **Code can leave through a registry.** While `install.sh` or a command with a network runs, a misled agent's code could upload the project to an allowed host. Empty `hosts`, with the libraries in the image, prevents it. A container is a strong wall, not a perfect one ([ADR-0058](docs/adr/0058-closed-box.md)).
- **Code goes to Anthropic.** What the agents read is sent under the developer's own account. A project that must not leave the machine cannot use the factory.
- **github.com only.** No GitHub Enterprise, GitLab or Bitbucket.
- **Reach** is counted for JavaScript, TypeScript and Python only, by reading import lines and not with a compiler; dynamic uses are missed.
- **Long changes.** Reviewers get the first 200 KiB of a diff; the pull request says when it was cut.
- **Checks need a Linux container.** Projects that can be built only on Windows or macOS are not supported, and neither are checks that need Docker or a database server of their own.
- **The installer is unsigned** and there is no update service.
- **The hub is meant for a trusted network**: local certificates, no encryption at rest, clients created by an admin on the command line.
- **Coverage** is measured for the spine, the pack and the hub, not for the extensions and the dashboard, and not for code that runs in processes of its own, such as the stage guard.
- **No licence.** The repository has no licence file, so nobody is granted rights to use the code.

## Roadmap

Planned, none of it present: refinement and prioritizer agents; formal validation of agents' code; approved project profiles and more adapters; parallel jobs, many projects and staging; Slack and Sentry; macOS, and AWS as an option. Order, content and what proves each part: [slices.md](.claude/specs/roadmap/slices.md).

## Documentation

| | |
|---|---|
| [Project brief](docs/PROJECT_BRIEF.md) | Requirements |
| [ADRs](docs/adr/README.md) | Decisions and their reasons |
| [Interfaces](docs/interfaces.md) | Event contract, hub API, definitions of the numbers |
| [Privacy](docs/privacy.md) | What each part holds, and the limits of the guarantees |
| [Traceability](docs/traceability.md) | From each requirement to code and tests |
| [Glossary](docs/glossary.md) | Terms |
| [Runbooks](docs/runbooks) | Setup, first run, verification, hub, installer |
| [Plan](docs/plan.md) | Phases, decisions, open points |
