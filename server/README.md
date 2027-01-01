# XYPE hub

The hub's backend and its shared library, in the layout of the template_core template
(ADR-0006). The hub stores metadata only: accounts, token hashes and the run store (jobs,
transitions, agent runs, verdicts, bands, times, estimated cost). It never stores code, file
names, specs, reviews or transcripts.

| Path | Responsibility |
|---|---|
| `backend/` | The API: `main.py` (composition root), `api/` (routes, middleware), `services/`, `dal/`, `core/` (settings, clients); `Dockerfile` |
| `common_lib/` | Code every service imports: errors, settings, logging, tracing, correlation ids, clock, `SecretBytes`, auth values and the ORM models (`models/`, backend and migrations only) |
| `tests/unit/<package>/` | Unit tests, no I/O |
| `tests/integration/` | Real Postgres, Redis and edge proxy through testcontainers (Docker needed) |
| `tests/support/` | Fakes and contract suites shared by unit and integration tests (importable as `support`) |
| `tests/architecture/` | Runs the import-linter contracts from `pyproject.toml` |
| `migrations/` | Alembic revisions generated from `common_lib.models` and reviewed by hand (ADR-0035) |
| `requirements/` | `.in` files with direct dependencies, compiled `.txt` files with hashes (ADR-0007) |

## The run store (ADR-0047)

Spines post factory events to `POST /api/v1/events`; the dashboard reads `/board`, `/jobs`,
`/spending` and `/cycle-time` and follows `/stream`. The contract is in `docs/interfaces.md`.

| Path | Responsibility |
|---|---|
| `common_lib/factory.py` | The vocabulary, the events, and how a job's state folds from them |
| `common_lib/runs.py` | What the reads return, and the feature's errors |
| `backend/api/events.py`, `jobs.py`, `job_models.py` | The strict event bodies; the reads and the stream; their answers |
| `backend/services/runs/` | Seams, `RunService` (limits, windows, metrics) and `JobFeed` (the live feed) |
| `backend/services/webhooks/` | Signed hints of Jira that a ticket changed (ADR-0068); `backend/dal/webhooks/` keeps them |
| `backend/dal/runs/` | The ledger's writer and the queries |
| `backend/core/metrics.py` | The factory metrics |

A new word in the spine's stages, statuses, events, agents or lenses needs the same word in
`common_lib/factory.py` and a migration of the CHECKs; `tests/unit/common_lib/test_factory.py`
fails until they match.

## Local development setup

Python 3.12. From `server/`, on Windows (PowerShell):

```powershell
py -3.12 -m venv .venv
.venv\Scripts\Activate.ps1
```

On Linux or macOS:

```bash
python3.12 -m venv .venv
source .venv/bin/activate
```

Then install the pinned tools and make the packages importable:

```bash
python -m pip install --require-hashes -r requirements/dev.txt
python -m pip install -e . --no-deps
```

Create the local dev CA once from the repository root for the compose stack (ADR-0036;
Git ignores `deploy/certs/`; the integration tests issue their own throwaway CA):

```bash
python tools/server_tool.py python -m devtools.dev_ca
```

Install the Git hooks once from the repository root with `pre-commit install`. The mypy and
import-linter hooks run from `server/.venv` through `tools/server_tool.py`, so the venv does
not have to be active.

## Running the checks

With the venv active, from `server/`:

```bash
ruff format --check .
ruff check .
mypy
lint-imports
pytest --cov
```

From the repository root without activating it: `python tools/server_tool.py <tool> [args]`.
Unit tests run by default; `pytest -m integration` runs the testcontainers tests (they pull
the images pinned in `deploy/docker-compose.yml` and build the edge image, whose first build
downloads its base images and npm packages). A network guard refuses every
connection from the test process to another machine (`tests/support/network_guard.py`, ADR-0012).
Coverage must stay at 85% or more.

The weekly deep checks (ADR-0055) need `requirements/deep.txt`: `crosshair check
tests/contracts/factory_rules.py` looks for a counterexample to the hub's rules, and `mutmut run`
alters `common_lib/factory.py` and `runs.py` and expects a test to fail. On Windows mutmut starts a
process per mutant and is slow.

## Adding or upgrading a dependency

Add the direct dependency to the right `.in` file with a one-line reason, then recompile.
Service files come first, then `dev.in`, then `deep.in`, because each is constrained by the one before:

```bash
uv pip compile --universal --generate-hashes --python-version 3.12 requirements/dev.in -o requirements/dev.txt
```

`uv` is installed in the venv from `dev.txt`. To upgrade one package add
`--upgrade-package <name>`. Reinstall with `pip install --require-hashes -r requirements/dev.txt`,
run the checks, and commit the `.in` and `.txt` files together. CI recompiles and fails if the
`.txt` files are out of date. If it reports drift without an `.in` change (new wheels for a
pinned version change the hash list), recompile and commit the result.

## Changing the database schema

Change a model in `common_lib/models`, then generate a revision against an empty
database (for example a throwaway `postgres` container with `CREATE SCHEMA migrations;`,
or one that mounts `deploy/docker/postgres/initdb/`)
and review it by hand before committing:

```bash
alembic revision --autogenerate -m "<short description>"
```

`alembic` reads `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASSWORD` (the schema
owner role), and `TLS_CA_FILE` (the dev CA's `ca.crt`): it connects over TLS
only. `pytest -m integration` then checks that the migrations build exactly the
models' schema. In compose, the `migrate` service applies them before the backend starts.
