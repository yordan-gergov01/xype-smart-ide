# XYPE Factory

XYPE Factory is a standalone IDE (a Code-OSS fork) that is a layer over the user's own Claude Code, with a built-in software factory: a ticket goes through intake, spec, build, gate, review and risk to a pull request with evidence, and a human approves the spec and merges. A TypeScript spine runs the pipeline; a Python hub stores metadata only (ADR-0040).

Overview: [README.md](README.md) · Requirements: [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md) · Plan: [docs/plan.md](docs/plan.md) · ADRs: [docs/adr/](docs/adr/README.md) · Interfaces: [docs/interfaces.md](docs/interfaces.md) · Glossary: [docs/glossary.md](docs/glossary.md) · Traceability: [docs/traceability.md](docs/traceability.md) · Privacy: [docs/privacy.md](docs/privacy.md)

## Talking to the owner

- Chat with the owner in **Bulgarian**. Code, docs, commits and comments are in **English**.
- Default branch is `master`. Work on short-lived branches (`feat/…`, `fix/…`, `chore/…`, `docs/…`).

## Module map

| Path | What lives there |
|---|---|
| `packages/factory-spine/` | The spine and CLI `xype-factory`: state machine and job files now; orchestrator, runner seam, gate, risk, evidence next |
| `packages/factory-pack/` | The standards pack: the stage guard (hook and fixed deny rules) and the overlay templates now; agents, review lenses, risk rules next |
| `packages/config/` | Every limit, time, size and address of the TypeScript code, in one file (ADR-0059); the hub's are in `server/common_lib/tuning.py` |
| `server/backend/` | The hub: REST `/api/v1` in `api/` → `services/<feature>/` → `dal/<feature>/`; `main.py` and `admin_cli.py` are its composition roots |
| `server/common_lib/` | Shared by the hub: errors, settings, logging, tracing, auth values, ORM models |
| `server/migrations/`, `server/tests/` | Alembic; tests (`unit/`, `integration/`, `architecture/`) |
| `clients/xype-ai/` | VS Code extension: the Factory panel, and the dashboard in a tab |
| `clients/xype-home/` | VS Code extension: the IDE's themes, home page and default settings |
| `packages/design-tokens/` | Brand colours, fonts and the mark from xype.io |
| `clients/webview-ui/` | The dashboard, React + TS + Vite: Board, Spending, Cycle time |
| `deploy/` | docker compose, Grafana, Prometheus, OTel, `env/.env.example` |
| `fork/` | Code-OSS fork: pin, patches, `product.json` overlay, bundling; built by `ide-installer.yml` |
| `tools/` | Repo checks (size limits, commit messages, paid-API guards) |

## Commands

```bash
# Python 3.12 venv in server/.venv, setup in server/README.md (pip + hashed requirements)
python tools/server_tool.py ruff check . && python tools/server_tool.py ruff format --check .
python tools/server_tool.py mypy           # strict
python tools/server_tool.py lint-imports   # layer contracts
python tools/server_tool.py pytest         # unit; add -m integration for testcontainers
npm ci && npm run check                    # Node: npm only; format, lint, tsc, build, tests, jscpd
python tools/check_size.py                 # 500-line source limit
pre-commit run --all-files                 # everything CI runs that is fast
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env up -d   # docs/runbooks/local-dev.md
```

Repo tooling needs Node 24 (`.nvmrc`) and Python ≥ 3.11; the server targets Python 3.12. Paid API endpoints are listed once in `tools/paid_api_hosts.txt` (hook, CI guard and settings stay in sync).

## Rules

All files in `.claude/rules/` apply and override defaults. Structure follows the templates `template_core` and `template_web` (ADR-0006). Start with [00-workflow](.claude/rules/00-workflow.md) and [01-git](.claude/rules/01-git.md).

## Definition of done

- Lint, types and tests pass for the touched modules; coverage ≥ 85% on core modules.
- Docs, ADRs, glossary and `docs/traceability.md` updated.
- Runs in docker compose.
- No real `claude` and no paid API was called (fake runner only).
- The `reviewer` subagent reviewed the staged diff.
- The owner confirmed the commit.

## Never

- Never commit, push, merge, rebase, tag, reset or delete branches without the owner's explicit yes.
- Never run a real `claude` or call a paid model API in tests, CI or tooling; only the owner runs real jobs, by hand.
- Never touch, read, store or forward Claude OAuth tokens or credentials; API-key mode stays off until the owner approves it.
- Never read or write real `.env` files or secrets; only `.env.example`.
- Never store code, file names, specs, reviews or transcripts in the hub, and never log bodies.
- Never let an agent change job state, lower a risk band, approve a spec or merge.
- Never add a dependency without stating why in the summary.
- Never exceed 500 lines per source file or 50 lines per function.
- Never mention or cite external books in the repo.
