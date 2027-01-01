# Architecture Decision Records

Format: [MADR](https://adr.github.io/madr/) — copy [`0000-template.md`](0000-template.md). One decision per file, numbered, never renumbered.

ADRs of the concept dropped on 2026-12-16 (0002–0005, 0013, 0015–0020, 0037–0039) were deleted with it (ADR-0040); git history keeps them, and their numbers are never reused. Kept ADRs carry a "Revised" line where the pivot changed them.

## Index

Foundations (Phases 0–2, kept):

| # | Title | Status | Brief |
|---|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions with MADR | Accepted | §7.9, §9 |
| [0006](0006-monorepo-layout.md) | Repository layout: the server and web templates | Accepted | §2 |
| [0007](0007-python-dependencies.md) | Python dependencies: pip with compiled, hashed requirements files | Accepted | §6 |
| [0008](0008-npm-typescript-tooling.md) | TypeScript tooling: npm workspaces, TypeScript 6.0, ESLint import rules | Accepted | §6 |
| [0009](0009-no-di-framework.md) | No DI framework: constructor injection in composition roots | Accepted | §7.1 |
| [0010](0010-configuration.md) | Configuration via pydantic-settings, environment only | Accepted | §7.3 |
| [0011](0011-observability.md) | Observability: structlog JSON, OpenTelemetry, Prometheus; metadata only | Accepted | §6, §7.4, §7.5 |
| [0012](0012-paid-api-guard.md) | Paid-API guard: network guard in tests, hooks and CI checks; dependency scan and SBOM | Accepted | §4.6, §5.4, §5.5 |
| [0014](0014-auth-tokens-rate-limit.md) | Auth: admin-issued client credentials, short-lived access tokens, rotating refresh tokens, per-user rate limit | Accepted | §2.5, §5 |
| [0034](0034-local-stack-compose.md) | Local stack: compose networks, least privilege and memory limits | Accepted | §2.5, §6, §7 |
| [0035](0035-schema-migrations.md) | Schema migrations: Alembic from the models, owner and runtime roles, a migrate job | Accepted | §5.1, §6 |
| [0036](0036-tls-local-dev-ca.md) | TLS in transit with a name-constrained local dev CA; TLS-only listeners on every hop | Accepted | §5.6 |

The factory (Phase 3, approved by the owner on 2026-12-16):

| # | Title | Status | Brief |
|---|---|---|---|
| [0040](0040-layer-over-claude-code.md) | XYPE as a layer over Claude Code with a software factory | Accepted | §1, §2 |
| [0041](0041-claude-code-runner.md) | Runner: the user's headless Claude Code, accounts, limits and a fake runner | Accepted | §1.1, §4, §5.4 |
| [0042](0042-factory-spine.md) | Spine: state machine, deterministic orchestrator, `job.json` | Accepted | §1.2, §2.2, §3 |
| [0043](0043-standards-pack.md) | Standards pack and a per-project overlay | Accepted | §2.3, §2.4 |
| [0044](0044-risk-and-evidence-merge.md) | Risk bands and merge by evidence | Accepted | §3.5–§3.9, §3.12, §3.13 |
| [0045](0045-metadata-only-hub.md) | Hub: metadata only, webhooks, run store | Accepted | §2.5, §2.8, §5.1 |
| [0046](0046-dashboard.md) | Dashboard: one React app in the IDE and in the browser | Accepted | §1.4, §2.6 |
| [0047](0047-event-api-and-run-store.md) | Event API and run store: a ledger of strict events, polled for live updates | Accepted | §1.4, §2.5, §2.6, §5.1 |
| [0050](0050-factory-panel.md) | Factory panel: the spine's own commands behind the IDE's dialogs, shipped with the extension | Accepted | §2.1, §2.8, §1.3 |
| [0051](0051-dashboard-client.md) | Dashboard client: a hub seam per host, tokens in memory, events as signals | Accepted | §1.4, §2.6 |
| [0053](0053-spine-hub-events.md) | Spine to hub: a local outbox, sent in the background, signed in from the environment | Accepted | §2.2, §2.8, §5.1 |
| [0054](0054-dashboard-in-the-ide.md) | Dashboard in the IDE: the extension asks the hub, the sign-in is kept in the IDE's secret storage | Accepted | §1.4, §2.6 |

The standalone IDE (Phase 8):

| # | Title | Status | Brief |
|---|---|---|---|
| [0048](0048-code-oss-fork.md) | Code-OSS fork: a pinned release, small patches, Open VSX, no Copilot | Accepted | §2.7, §8.1–§8.3 |
| [0049](0049-design-tokens.md) | Design tokens: one JSON from xype.io, themes generated over upstream's | Accepted | §8.1, §8.2 |

Verification (Phase 7):

| # | Title | Status | Brief |
|---|---|---|---|
| [0052](0052-browser-verifier.md) | Browser verifier: checks as data, run by the spine's own program (amendment: nightly explorer) | Accepted | §3.10, §5.2, §5.3, §5.5 |
| [0056](0056-check-before-merge.md) | Checks before the merge, and a test account for them | Accepted | §3.9, §3.10, §5.3, §5.5 |

Measurement (Phase 9):

| # | Title | Status | Brief |
|---|---|---|---|
| [0055](0055-deep-checks.md) | Deep checks of this repository: mutation testing, counterexamples, static analysis | Accepted (the owner, 2026-12-25) | §3.4, §7.7 |
| [0057](0057-retro.md) | The retro: changes to the factory proposed from its own jobs | Accepted (the owner, 2026-12-27) | §1.3, §1.5, §3.11, §5.1, §5.2 |
| [0058](0058-closed-box.md) | Agents run commands only in a closed Docker box | Proposed | §2.9, §4.4, §5.3 |
| [0059](0059-settings-in-one-place.md) | The values of the code in one place | Proposed | §7.1, §7.3 |
| [0060](0060-runs-without-a-terminal.md) | Runs without a terminal: a program of its own behind the panel | Proposed | §1.3, §2.1 |
| [0061](0061-limits-of-a-job.md) | Limits hold for a whole job, and only a person raises them | Proposed | §2.2, §3.14 |
| [0062](0062-setup-without-a-terminal.md) | Setup and sign-ins without a terminal: typed answers over the channel | Proposed | §2.1 |
| [0063](0063-one-name.md) | One name, XYPE Factory, and the old settings come along | Proposed | §2.7, §8.1 |
| [0064](0064-evaluation-data.md) | What the evaluation counts: numbers and fixed words, noted where they happen | Proposed | §2.8, §3.11, §5.1 |
| [0065](0065-inbound-events.md) | One contract for every source of work: an event points, the spine reads | Proposed | §1.2, §3.11, §5.1, §5.2, §6 |
| [0066](0066-jira-cloud.md) | Jira Cloud: everyone's own sign-in, and a person reads before a job starts | Proposed | §1.2, §2.8, §3.11, §5.1, §5.2, §6 |
| [0067](0067-jira-writes.md) | Jira: the ticket follows its job, in a person's name and only with their yes | Proposed | §2.8, §3.11, §5.1, §5.2, §6 |
| [0068](0068-tracker-webhooks.md) | Webhooks of Jira: a signed hint that a ticket changed, and nothing else of it | Proposed | §2.8, §3.11, §5.1, §6 |
| [0069](0069-triage.md) | The triage: a first look at every report, and nothing happens by itself | Proposed | §1.2, §2.8, §3.11, §5.1, §5.2, §6 |

Planned (written in the phase that makes the decision):

| Topic | Phase |
|---|---|
| Proposals from Slack and Sentry | roadmap 7.1 |
