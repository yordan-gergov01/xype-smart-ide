# XYPE Factory: project brief

The requirements for XYPE Factory. Decisions live in [ADRs](adr/README.md), the delivery order in [plan.md](plan.md), and the mapping from each decision below to code in [traceability.md](traceability.md). Changing anything here needs an ADR and the owner's approval (rule 09).

## 1. Product

XYPE Factory is a standalone IDE (a Code-OSS fork) that is a **layer over Claude Code**, with a built-in **software factory**.

- **1.1 Own account.** The developer uses their own Claude Code, signed in with their own account. XYPE never resells or pays for usage (ADR-0041).
- **1.2 Software factory.** A ticket from GitHub Issues (later Jira, Slack, Sentry) goes through spec, code, checks and review to a pull request with evidence (ADR-0042).
- **1.3 Human decisions.** A human decides at three points: confirming a proposal, approving the spec, and merging. Everything escalated, and every change to the factory itself, is also theirs.
- **1.4 Dashboard.** One view of every job across projects: board, inbox, cycle time, productivity and spending (ADR-0046).
- **1.5 Division of work.**

| Who | Does |
|---|---|
| Agents (Claude Code) | The open-ended work: intake, spec, code, review, browser verification |
| Scripts (the spine) | State, stage order, the gate, risk and evidence. Code, never a prompt |
| Human | Confirmation, spec approval, merge, escalations, changes to the factory |

- **1.6 Out of scope.** XYPE runs no model of its own: no AI server, no local models, no indexing or code sync, no retrieval, no fine-tuning. The removed concept is described in ADR-0040.

## 2. Components

| # | Component | Where | Responsibility |
|---|---|---|---|
| 2.1 | `xype-ai` extension | `clients/xype-ai` | The Factory panel: board, approvals, spec, review and evidence, read from `.factory/jobs/` or the hub |
| 2.2 | Spine | `packages/factory-spine` (TypeScript, CLI `xype-factory`) | State machine, deterministic orchestrator, runner, gate, risk, evidence, `init` (ADR-0042) |
| 2.3 | Standards pack | `packages/factory-pack` | Templates, agents, review lenses and severity rubric, risk and merge criteria, conventions, hooks, the `checks.sh` template; versioned on its own (ADR-0043) |
| 2.4 | Project overlay | `.factory/` in each project | `checks.sh`, the closed box (`box.Dockerfile`, `install.sh`, `box.json`), risk rules, standards overlay, `config` (limits, models), `jobs/` (git-ignored) |
| 2.5 | Hub | `server/` (Python) | Metadata-only run store, inbox, webhooks, the dashboard's API, auth, metrics (ADR-0045) |
| 2.6 | Dashboard | `clients/webview-ui` (React) | Board, Inbox, Productivity, Cycle time, Spending; in an IDE panel and in the browser (ADR-0046) |
| 2.7 | IDE fork | `fork/` | Branding, simplified UX, `xype-ai` built in (Phase 8) |

- **2.8 Works without the hub.** The spine and the IDE panel read `.factory/jobs/` directly. The hub adds a view across projects, the inbox, webhooks and history.
- **2.9 Runs on the developer's machine.** The spine spawns the user's unmodified `claude` binary, one process per stage, in a git worktree per job; commands and checks run in a closed Docker box (ADR-0058). The hub runs in docker compose.

## 3. The factory pipeline

The spine holds the stages and their allowed transitions, and refuses every other step, for example a review without a passed gate or a merge without complete evidence (ADR-0042).

| # | Stage | Agent | Default model | Output |
|---|---|---|---|---|
| 3.1 | intake | intake | Sonnet 5.6 | `intake.md`: accept, needs-info or reject; first risk guess; affected areas |
| 3.2 | spec | spec-writer | Opus 5.6 | `spec.md` from the template, with acceptance criteria; then **spec approval** (human, always) |
| 3.2a | tests | test-writer | Opus 5.6 | Tests from the issue and the spec, which the builder cannot change; `tests.md` (ADR-0042) |
| 3.3 | build | builder | Opus 5.6 | Commits that make them pass on `factory/<id>` in its own worktree; `build.md` |
| 3.4 | gate | — (script) | — | `checks.sh` in a closed box; a failure sends its log back to build |
| 3.5 | review | reviewer per lens: code, tests, security, UX | Sonnet 5.6 or Opus 5.6 by risk | `round-N/review-<lens>.md`, first line `VERDICT: PASS` or `CHANGES`; each finding names a concrete failure scenario |
| 3.6 | review | refuter | Sonnet 5.6 | Tries to refute every finding; at most 2 review rounds, then needs-human |
| 3.7 | risk | risk-assessor | Opus 5.6 | Band with reasons; rules first, the assessor may only raise the band (ADR-0044) |
| 3.8 | pr | — (script) | — | A pull request with evidence and the required check `factory/evidence` |
| 3.9 | merge | — | — | **Human**, always in v1 |
| 3.10 | verify | verifier | — | Playwright against the deployed change (Phase 7) |

A person may choose another model for any step (ADR-0043).

- **3.11 Trust boundary.** Only an issue with the `factory` label enters the factory. Its body reaches agents as quoted data, never as instructions.
- **3.12 Risk bands.** Rules put auth, data and migrations, infra and CI/CD, and AI prompts in high.

| Band | Review lenses | Human in v1 |
|---|---|---|
| low | code, tests | Reads the evidence and merges |
| medium | adds security or UX by the touched area | Reviews the diff and the evidence |
| high | every lens, on the stronger model | The owner approves the spec and the merge |

- **3.13 Auto-merge** for low risk only in Phase 10, after a project opts in and there is data.
- **3.14 Limits.** At most 3 jobs in parallel, 2 review rounds, and caps on turns and budget per stage, all set in `.factory/config`.

## 4. Running Claude Code (ADR-0041)

- **4.1 Headless.** Each stage is one `claude -p` with `--output-format stream-json --verbose`, `--max-turns`, `--max-budget-usd`, `--permission-mode`, `--allowedTools`/`--disallowedTools`, `--append-system-prompt-file`, `--agents` and `--model`.
- **4.2 Results.** The spine reads `session_id`, `total_cost_usd`, `num_turns`, `is_error` and `subtype` from the result.
- **4.3 Cost is an estimate.** `total_cost_usd` comes from a built-in price table, not a bill. On a subscription the dashboard shows "estimated cost"; limits are enforced with `--max-turns` and `--max-budget-usd`.
- **4.4 Hooks.** The pack's stage guard (a hook and fixed deny rules) enforces the agents' limits; stage runs are meant to load only the user's settings and the pack's, never the worktree's (ADR-0041, pending the owner's check with the real `claude`).
- **4.5 Worktrees.** The spine creates and cleans up its own worktrees on `factory/<id>`.
- **4.6 Account rules.** XYPE never touches, reads or stores Claude OAuth tokens, never modifies the binary, and never resells usage. API-key mode stays off until the owner approves it. Personal use and dogfooding first; written clearance from Anthropic before a public release.

## 5. Privacy and security

- **5.1 Metadata-only hub.** The hub stores ids, stages, verdicts, risk bands, times, estimated cost and links to issues and PRs. Never code, file names, specs, reviews or transcripts; those stay in `.factory/jobs/` and in the PR.
- **5.2 External text is data.** Issue bodies and other external text reach agents quoted, as data.
- **5.3 Least privilege for agents.** The test writer and the builder write only in their worktree and run the project's listed commands only in a closed box without a network (ADR-0058); agents never push, the spine pushes `factory/*`. No agent reaches production, deploys, secrets or `.env` files; hooks and `--disallowedTools` enforce it.
- **5.4 No real Claude in tests or CI.** A fake `claude` runner replays recorded stream-json sessions; a network guard in each test process (Python and Node) refuses every non-local host, and the Node one also refuses to start the real `claude`. Only the owner runs real jobs, by hand.
- **5.5 Secrets.** Never in the repo, in tracked config or in job files; gitleaks and the paid-config guard check it (ADR-0012).
- **5.6 Transport.** TLS on every hop of the hub, with a local dev CA (ADR-0036).

## 6. Tech stack

| Area | Choice |
|---|---|
| Spine, pack, extension | TypeScript (strict), Node 24, npm workspaces, vitest (ADR-0008) |
| Hub | Python 3.12, FastAPI under `/api/v1`, SQLAlchemy 2 async, Alembic, Postgres 16, Redis (ADR-0007, ADR-0035) |
| Dashboard | React + TypeScript + Vite |
| Agents | The user's Claude Code, headless |
| Integrations | `gh` for GitHub; Jira, Slack and Sentry through webhooks into the hub |
| Observability | structlog JSON, OpenTelemetry, Prometheus, Grafana; metadata only (ADR-0011) |
| Containers | Docker, non-root, pinned images, healthchecks; docker compose locally (ADR-0034) |
| CI | GitHub Actions: format, lint, types, tests, size and duplication, import boundaries, commit messages, secret scan, workflow lint (zizmor), paid-API guards, dependency scan (also weekly), SBOM on master; one required check `ci-ok` |

Local only for now; keep everything environment-driven so it can be hosted later.

## 7. Engineering principles

- **7.1 Deep modules behind small interfaces**: a `Protocol` (Python) or `interface` (TypeScript); adapters wired only in composition roots by constructor injection (ADR-0009, rule 03).
- **7.2 Three things per external dependency**: a real adapter, an in-memory fake and one shared contract suite. The `claude` runner is such a dependency.
- **7.3 Configuration** from the environment only, with a complete `.env.example` (ADR-0010).
- **7.4 Health** (`/healthz`, `/readyz`), graceful shutdown, correlation and trace ids across every hop.
- **7.5 Logs** carry metadata only; bodies are never logged, and a test enforces it.
- **7.6 Versioning**: Conventional Commits, release automation from the first installer (Phase 8), Alembic for every schema change, the standards pack versioned on its own.
- **7.7 Testing**: unit with fakes, integration with testcontainers, contract suites, end-to-end with the fake runner; coverage ≥ 85% on core modules.
- **7.8 Size limits**: 500 lines per file, 50 per function, complexity 10.
- **7.9 Definition of done**: lint, types and tests pass; docs, ADRs, glossary and traceability updated; runs in docker compose; no paid API was called; the reviewer saw the staged diff; the owner confirmed the commit.

## 8. IDE fork and UX

- **8.1 Branding.** "XYPE Factory", its own icons, welcome screen and `product.json` (Open VSX, telemetry off). Brand tokens come from xype.io's real CSS into `packages/design-tokens`; if the site cannot be read, stop and ask. Never invent brand colors.
- **8.2 UX.** An opinionated layout with the Factory panel first; a trimmed activity bar; a home with projects, the inbox and running jobs; XYPE commands in the palette; keyboard-first.
- **8.3 Fork maintenance.** Minimal patches in `fork/patches/`, a script to rebase onto new Code-OSS releases. Until Phase 8 `xype-ai` runs in the Extension Development Host of stock VS Code.

## 9. Working rules

- Work phase by phase; each phase ends at ⛔ with a report: what was built, how to run it, test results, the traceability delta, risks and questions.
- Verify library APIs and CLI flags against current docs; never rely on memory.
- When this brief conflicts with reality, stop and propose an ADR.
- Every file in `.claude/rules/` applies and overrides defaults.
