# Traceability: brief decisions → ADRs → code

Every numbered decision in [PROJECT_BRIEF.md](PROJECT_BRIEF.md) §1–§8 has a row. Status values: `planned (phase N)`, `in progress`, `implemented`, `deviation (ADR-NNNN)`. Rows marked `implemented` link code **and** tests; planned rows link no code paths, only the rule that already binds the work (`rule:`). Checked with the `traceability-check` skill.

| # | Decision (brief §) | Status | ADR | Code / tests |
|---|---|---|---|---|
| T1 | The user's own Claude Code and account; no reselling (1.1, 4.6) | planned (3, 4) | ADR-0041 | — |
| T2 | Software factory from ticket to PR with evidence (1.2) | planned (3, 4) | ADR-0042 | — |
| T3 | Human confirms proposals, approves specs, merges (1.3, 3.2, 3.9) | in progress (spec approval and merge are human-only events in `packages/factory-spine/src/transitions.ts`, tested in `transitions.test.ts`; UI in 4.6) | ADR-0042, ADR-0044 | — |
| T4 | Dashboard: board, inbox, productivity, cycle time, spending (1.4, 2.6) | planned (5) | ADR-0046 | — |
| T5 | Agents do open work, the spine owns state and order, humans decide (1.5) | in progress (state, order and human-only events done; agents from 4.x; stage guard in 3.5a) | ADR-0042 | `packages/factory-spine/src/transitions.ts`, `packages/factory-spine/src/fs-job-store.ts`; tests: `packages/factory-spine/src/transitions.test.ts`, `packages/factory-spine/src/job-store.test.ts` |
| T6 | No own model, indexing, sync, retrieval or fine-tuning (1.6) | implemented (removed in commit d93d0a7; nothing enforces it yet) | ADR-0040 | — |
| T7 | `xype-ai` Factory panel (2.1) | planned (4) | ADR-0042 | — |
| T8 | Spine with CLI `xype-factory` (2.2) | in progress (state, job files and CLI done; runner done; orchestrator, gate and evidence in 3.5–4.5) | ADR-0042 | `packages/factory-spine/src/`; tests: `packages/factory-spine/src/cli.test.ts`, `packages/factory-spine/src/job-store.test.ts`, `packages/factory-spine/src/job-file.test.ts` |
| T9 | Standards pack, versioned (2.3) | planned (3) | ADR-0043 | — |
| T10 | Per-project overlay `.factory/`, `init` (2.4) | planned (3) | ADR-0043 | — |
| T11 | Hub: auth, health, metrics (2.5) | implemented | ADR-0014, ADR-0045 | `server/backend/api/auth.py`, `server/backend/api/health.py`, `server/backend/services/auth/`, `server/backend/services/health/`, `server/backend/dal/auth/`, `server/backend/admin_cli.py`; tests: `server/tests/unit/backend/test_auth_api.py`, `test_auth_service.py`, `test_auth_contracts.py`, `test_access_tokens.py`, `test_health.py`, `server/tests/integration/test_auth_stores.py`, `test_probes.py` |
| T12 | Hub: run store, inbox, webhooks, event API (2.5) | planned (5, 6) | ADR-0045 | — |
| T13 | IDE fork with `xype-ai` built in (2.7, 8.1–8.3) | planned (8) | — | — |
| T14 | Works without the hub (2.8) | planned (3) | ADR-0042, ADR-0045 | — |
| T15 | Runs on the developer's machine, one `claude` per stage, worktree per job (2.9, 4.5) | planned (3, 4) | ADR-0041 | — |
| T16 | Stages and transitions in code; out-of-order steps refused (3, 3.1–3.10) | implemented (evidence completeness before `pr.opened` in 4.5) | ADR-0042 | `packages/factory-spine/src/transitions.ts`; test: `packages/factory-spine/src/transitions.test.ts` |
| T17 | Trust boundary: the `factory` label, external text as data (3.11, 5.2) | planned (4) | ADR-0042 | rule: `.claude/rules/07-security-privacy.md` |
| T18 | Risk bands by rules, raised only by the assessor; lenses per band (3.7, 3.12) | in progress (the band can only rise, `packages/factory-spine/src/transitions.ts`; rules and lenses in 3.6 and 4.4) | ADR-0044 | — |
| T19 | Refuter and at most 2 review rounds (3.5, 3.6) | in progress (2 rounds, then needs-human, `packages/factory-spine/src/transitions.ts`; refuter in 4.4) | ADR-0044 | — |
| T20 | PR with evidence and required check `factory/evidence` (3.8) | planned (4) | ADR-0044 | — |
| T21 | Browser verification with Playwright (3.10) | planned (7) | — | — |
| T22 | Auto-merge for low risk only after opt-in (3.13) | planned (10) | ADR-0044 | — |
| T23 | Limits: parallel jobs, review rounds, turn and budget caps (3.14) | planned (3) | ADR-0041, ADR-0043 | — |
| T24 | Headless `claude -p` with stream-json, limits and tool lists (4.1, 4.2) | implemented (the runner and its stage guard; stage configs in 4.x) | ADR-0041 | `packages/factory-spine/src/runner.ts`, `packages/factory-spine/src/claude-process-runner.ts`, `packages/factory-spine/src/stream-json.ts`; test: `packages/factory-spine/src/runner.test.ts` |
| T25 | Cost shown as an estimate; limits by turns and budget (4.3) | in progress (turn and budget caps passed per stage, `estimatedCostUsd` returned; shown in Phase 5) | ADR-0041 | `packages/factory-spine/src/runner.ts`; test: `packages/factory-spine/src/runner.test.ts` |
| T26 | The pack's hooks apply in headless runs (4.4) | in progress (stage guard done; owner's check with the real `claude` pending) | ADR-0041, ADR-0043 | `packages/factory-pack/src/hooks/stage-guard.mjs`, `packages/factory-pack/src/index.ts`; tests: `packages/factory-pack/src/stage-guard.test.ts`, `packages/factory-spine/src/runner.test.ts` |
| T27 | Metadata-only hub schema (5.1) | in progress (baseline schema and privacy test done; the run store in slice 5.1) | ADR-0045, ADR-0035 | `server/common_lib/models/`, `server/migrations/versions/0001_baseline_schema.py`; tests: `server/tests/unit/common_lib/test_models_privacy.py`, `server/tests/integration/test_migrations.py` |
| T28 | Least privilege for agents through hooks and tool lists (5.3) | in progress (fixed guard done; per-stage tool lists in 4.x) | ADR-0041, ADR-0043 | `packages/factory-pack/src/`; rule: `.claude/rules/07-security-privacy.md`; test: `packages/factory-pack/src/stage-guard.test.ts` |
| T29 | No real Claude or paid API in tests or CI (5.4) | implemented | ADR-0012, ADR-0041 | `server/tests/support/network_guard.py`, `tools/vitest-network-guard.mjs`, `packages/factory-spine/src/testing/fake-runner.ts`, `packages/factory-spine/src/testing/fake-claude.mjs`, `.claude/hooks/pre-bash-guard.mjs`, `tools/check_paid_api.py`, `tools/check_paid_config.py`, `tools/paid_api_hosts.txt`; tests: `server/tests/architecture/test_network_guard.py`, `packages/factory-spine/src/network-guard.test.ts`, `tools/test_repo_checks.py`, `.claude/hooks/hooks.test.mjs` |
| T30 | Secrets never in the repo or tracked config (5.5) | implemented | ADR-0012 | `.gitleaks.toml`, `.pre-commit-config.yaml`, `tools/check_paid_config.py`; test: `tools/test_repo_checks.py` |
| T31 | TLS on every hub hop with a local dev CA (5.6) | implemented | ADR-0036 | `server/devtools/dev_ca.py`, `server/common_lib/tls.py`, `deploy/docker/`; tests: `server/tests/unit/common_lib/test_tls.py`, `server/tests/unit/devtools/test_dev_ca.py`, `server/tests/integration/test_probes.py` |
| T32 | Hub stack: Python, FastAPI, SQLAlchemy, Alembic, Postgres, Redis (6) | implemented | ADR-0007, ADR-0035 | `server/`; tests: `server/tests/integration/test_migrations.py`, `test_auth_stores.py` |
| T33 | Containers non-root, pinned, healthchecks; compose locally (6) | implemented | ADR-0034 | `deploy/docker-compose.yml`; test: `server/tests/unit/deploy/test_compose.py` |
| T34 | CI checks (6) | implemented | ADR-0012 | `.github/workflows/ci.yml` (`ci-ok` required on master), `.pre-commit-config.yaml`; test: `tools/test_repo_checks.py` (the repo checks CI runs) |
| T35 | Deep modules, Protocols, constructor injection in composition roots (7.1) | implemented | ADR-0006, ADR-0009 | `server/backend/main.py`, `server/backend/core/`, `server/pyproject.toml`; test: `server/tests/architecture/test_import_contracts.py` |
| T36 | Real adapter, fake and contract suite per dependency (7.2) | implemented (auth stores, job store, runner) | ADR-0041 | `server/tests/support/contracts/`, `packages/factory-spine/src/testing/job-store-contract.ts`, `packages/factory-spine/src/testing/runner-contract.ts`; tests: `server/tests/unit/backend/test_auth_contracts.py`, `server/tests/integration/test_auth_stores.py`, `packages/factory-spine/src/job-store.test.ts`, `packages/factory-spine/src/runner.test.ts` |
| T37 | Configuration from the environment only (7.3) | implemented | ADR-0010 | `server/common_lib/settings.py`, `server/backend/core/settings.py`, `deploy/env/.env.example`; tests: `server/tests/unit/common_lib/test_keyed_secrets.py`, `server/tests/unit/deploy/test_compose.py` |
| T38 | Health, readiness, graceful stop, correlation and trace ids (7.4) | implemented | ADR-0011 | `server/backend/api/health.py`, `server/common_lib/correlation.py`, `server/common_lib/tracing.py`; tests: `server/tests/unit/backend/test_health.py`, `server/tests/unit/common_lib/test_observability.py` |
| T39 | Metadata-only logs; bodies never logged (7.5) | implemented | ADR-0011 | `server/common_lib/logging_config.py`, `server/backend/api/middleware.py`; test: `server/tests/unit/backend/test_privacy.py` |
| T40 | Versioning: Conventional Commits and Alembic (7.6); release automation planned (8) | implemented | ADR-0035 | `tools/check_commit_msg.py`, `server/migrations/`; test: `tools/test_repo_checks.py` |
| T41 | Test pyramid and coverage ≥ 85% (7.7) | in progress (unit, integration and contract for the hub; e2e with the fake runner in Phase 3) | — | `server/pyproject.toml` (coverage gate) |
| T42 | Size limits (7.8) | implemented | — | `tools/check_size.py`, `tools/size_limits.toml`, `eslint.config.js`; test: `tools/test_repo_checks.py` |
| T43 | Brand tokens from xype.io, never invented (8.1) | planned (5) | — | — |
| T44 | Dashboard stack: React, TypeScript, Vite (6) | planned (5) | ADR-0046 | — |
| T45 | Integrations: `gh` for GitHub; Jira, Slack, Sentry by webhook (6) | planned (4, 6) | ADR-0045 | — |
| T46 | Definition of done (7.9) | implemented | ADR-0001 | `CLAUDE.md`, `.claude/rules/00-workflow.md`, `.claude/agents/reviewer.md`, `.pre-commit-config.yaml`; test: `tools/test_repo_checks.py` |
