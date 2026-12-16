# 0006 — Repository layout: the server and web templates

- Status: Accepted (layout chosen by the project owner on 2026-11-07)
- Date: 2026-11-07
- Revised: 2026-12-16 for the factory pivot (ADR-0040)
- Deciders: project owner
- Brief reference: §2

## Context and problem statement

The first brief proposed one Python package per server module (`server/<module>/`, about 16 packages) plus composition roots in `server/apps/`. Two project templates already exist, `template_core` (Python services) and `template_web` (React + Vite), and the owner wants XYPE IDE to follow their structure so that projects built on them look the same.

## Decision drivers

- One structure across projects built on the templates: anyone who knows the templates can navigate this repo.
- Layering checked by tools (import-linter, ESLint), not by review.
- Small number of deployable units; no speculative packages.

## Considered options

1. **template_core layout for `server/`, template_web layout for the React clients.**
2. One uv workspace package per module, `server/apps/` composition roots.

## Decision outcome

Chosen option: **1**, because the owner chose it and it keeps the structure uniform with the templates.

### Server (`server/`, one Python project: the hub)

| Path | Responsibility |
|---|---|
| `backend/` | The hub's only network entry point: REST `/api/v1`, health, metrics. Owns the database |
| `backend/api/<feature>.py` (routes under `/api/v1`), `backend/api/dependencies/` | REST transport only: parse, call a service, map the result |
| `backend/services/<feature>/` | Business rules, one package per feature (auth, health, and from Phase 5 the run store, inbox and webhooks). Each declares the small `Protocol`s it needs |
| `backend/dal/<feature>/` | Every Postgres (SQLAlchemy) and Redis access; returns plain records |
| `backend/core/` | Settings, connections and the wiring shared by the composition roots |
| `backend/main.py`, `backend/admin_cli.py` | Composition roots |
| `common_lib/` | Imported by every service: errors, settings base, logging, tracing, correlation ids, clock, `SecretBytes`, auth values, ORM models |
| `migrations/` | Alembic revisions (ADR-0035) |
| `tests/unit/<package>/`, `tests/integration/`, `tests/architecture/` | Tests; the architecture tests run the import-linter contracts |
| `requirements/` | Pinned, hashed dependencies per service (ADR-0007) |

Import contracts (import-linter, run by pre-commit, CI and `tests/architecture`):

- `backend.api` → `backend.services` → `backend.dal` (layers); the API never touches stores directly.
- `backend.services` never imports transports, `fastapi` or store clients.
- `common_lib` outside `common_lib.models` imports no web framework, cache, HTTP client or ORM; the models know no service, transport or cache.
- No service imports the developer tools.

### TypeScript (`clients/`, `packages/`)

- npm workspaces (ADR-0008).
- `clients/webview-ui/` (the dashboard, ADR-0046) follows template_web: `src/{features,components/{ui,layout},lib,utils,config,types,providers,pages,routes}`, `@/` alias, ESLint `no-restricted-imports` rules: features never import other features; shared code never imports features, pages or routes.
- `clients/xype-ai/` (VS Code extension) is not a web app; it takes the tooling and the boundary style, with its own folders.
- `packages/factory-spine/` and `packages/factory-pack/` hold the spine and the standards pack (ADR-0042, ADR-0043).
- `packages/design-tokens/` stays the single source of brand tokens.

### Consequences

- Good: same structure and checks as the templates; layering is enforced; fewer packaging files.
- Good: the layering is stricter than the brief's per-package boundaries (api → services → dal).
- Bad: module boundaries inside `backend/services/` are import-linter contracts, not package boundaries; a contract must be added with each feature.

### Confirmation

`lint-imports` and `tests/architecture/test_import_contracts.py` pass in pre-commit and CI; each new feature package adds its contract in the same commit.

## Pros and cons of the options

### template layout

- Good: uniform with other projects built on the templates; worked example of every layer in template_core.
- Bad: deviated from the first brief's wording.

### One package per module

- Good: boundaries are packaging boundaries.
- Bad: about 16 `pyproject.toml` files and a workspace to maintain before most modules have code.

## More information

- Templates: `yordan-gergov01/template_core`, `yordan-gergov01/template_web`.
- ADR-0007 (Python dependencies), ADR-0008 (npm and TypeScript).
