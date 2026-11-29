# XYPE IDE

XYPE IDE is an AI-native IDE: a Code-OSS fork (branding + UX only) plus the built-in `xype-ai` extension, backed by a Python server (FastAPI + gRPC + RabbitMQ workers, Postgres/pgvector, Redis). The AI layer works only on registered repositories, templates, project context and conventions, plus the decision knowledge base and, when enabled, the web research tool (ADR-0039).

Requirements: [docs/PROJECT_BRIEF.md](docs/PROJECT_BRIEF.md) · Plan: [docs/plan.md](docs/plan.md) · ADRs: [docs/adr/](docs/adr/README.md) · Interfaces: [docs/interfaces.md](docs/interfaces.md) · Glossary: [docs/glossary.md](docs/glossary.md) · Traceability: [docs/traceability.md](docs/traceability.md)

## Talking to the owner

- Chat with the owner in **Bulgarian**. Code, docs, commits and comments are in **English**.
- Default branch is `master`. Work on short-lived branches (`feat/…`, `fix/…`, `chore/…`, `docs/…`).

## Module map

| Path | What lives there |
|---|---|
| `proto/xype/v1/` | gRPC contracts (buf v2) |
| `server/backend/` | Gateway (REST `/api/v1`, gRPC): `api/`, `grpc/` → `services/<feature>/` (orchestrator, router, retrieval, cache, tasks, agents, connectors, …) → `dal/<feature>/`; `main.py` is its composition root |
| `server/llm/`, `server/indexer/` | Workers over RabbitMQ (LLM providers; embeddings + indexing); no database access (the indexer reads session keys from the key store, `GET` only) |
| `server/common_lib/` | Shared by all services: errors, domain types, settings, logging, models, schemas, message contract |
| `server/migrations/`, `server/prompts/`, `server/evals/`, `server/tests/` | Alembic, versioned prompts, eval harness, tests (`unit/`, `integration/`, `architecture/`) |
| `clients/xype-ai/` | VS Code extension: context engine, gRPC client, `ToolExecutor` |
| `clients/webview-ui/`, `clients/admin-dashboard/` | React + TS + Vite |
| `packages/design-tokens/` | Single source of brand tokens |
| `deploy/` | docker compose, Grafana, Prometheus, OTel, `env/.env.example` |
| `fork/`, `finetune/` | Code-OSS fork build, fine-tuning experiment |
| `tools/` | Repo checks (size limits, guards) |

## Commands

```bash
# Python 3.12 venv in server/.venv, setup in server/README.md (pip + hashed requirements)
python tools/server_tool.py ruff check . && python tools/server_tool.py ruff format --check .
python tools/server_tool.py python -m devtools.gen_proto   # protobuf modules into server/gen (not committed)
python tools/server_tool.py mypy           # strict
python tools/server_tool.py lint-imports   # layer contracts
python tools/server_tool.py pytest         # unit; add -m integration for testcontainers
npm ci && npm run check                    # Node: npm only; format, lint, tsc, tests, jscpd
python tools/check_size.py                 # 500-line source limit
pre-commit run --all-files                 # everything CI runs that is fast
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env up -d   # docs/runbooks/local-dev.md
```

Some commands become available as Phase 1 slices land; see `docs/plan.md`. Repo tooling needs Node 24 (`.nvmrc`) and Python ≥ 3.11; the server targets Python 3.12. Paid API endpoints are listed once in `tools/paid_api_hosts.txt` (hook, CI guard and settings stay in sync).

## Rules

All files in `.claude/rules/` apply and override defaults. Structure follows the templates `template_core` and `template_web` (ADR-0006). Start with [00-workflow](.claude/rules/00-workflow.md) and [01-git](.claude/rules/01-git.md).

## Definition of done

- Lint, types and tests pass for the touched modules; coverage ≥ 85% on core modules.
- Docs, ADRs, glossary and `docs/traceability.md` updated.
- Runs in docker compose.
- No paid API call was made (mock or local models only).
- The `reviewer` subagent reviewed the staged diff.
- The owner confirmed the commit.

## Never

- Never commit, push, merge, rebase, tag, reset or delete branches without the owner's explicit yes.
- Never call a paid LLM or embedding API (DeepSeek, OpenRouter, …) outside Phase 10 approval.
- Never read or write real `.env` files or secrets; only `.env.example`.
- Never log request/response bodies, code, queries or answers.
- Never store plaintext code or file names on the server.
- Never add a dependency without stating why in the summary.
- Never exceed 500 lines per source file or 50 lines per function.
- Never mention or cite external books in the repo.
