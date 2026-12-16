# 03 — Architecture

- Do give every module a small public interface: a `typing.Protocol` (Python) or `interface` (TS) exported from the package root. Reason: callers depend on the seam, not the internals.
- Never import another module's internals; import only its public package. Enforced by import-linter contracts (Python) and ESLint `no-restricted-imports` (TS).
- Never let core code import a concrete store, process runner or HTTP client. Adapters are wired only in the composition roots (`server/backend/main.py` with `backend/api/dependencies/services.py`, `server/backend/admin_cli.py`, shared wiring in `backend/core/`; the spine's CLI entry) by constructor injection. No DI framework.
- Do keep the hub's layers one way: `api` (transport only) → `services` (business rules, no transport) → `dal` (every Postgres and Redis access). Layout: ADR-0006.
- Do give every external dependency three things: a real adapter, an in-memory fake, and a shared contract test both must pass. The `claude` runner is one (ADR-0041).
- Do prefer **deep modules**: a simple interface hiding real complexity. If deleting a module would only move its complexity to callers, it is shallow — merge it.
- Vocabulary (use consistently): **module**, **interface**, **seam**, **adapter**, **fake**, **composition root**, **depth**.
- The spine is the only writer of `.factory/jobs/<id>/job.json` and owns the stage order; agents never change job state or skip a stage (ADR-0042).
- Control flow of the factory is code, never a prompt. Agents do the open-ended work of one stage and return files; the spine decides what happens next.
- The hub stores metadata only and is never needed for a job to run (ADR-0045).
- Keep the IDE fork (`fork/`) limited to branding, UX simplification and bundling. Factory UI lives in `clients/xype-ai` and `clients/webview-ui`.
- Keep the hub's processes stateless; state lives in Postgres and Redis.
- Do keep everything environment-driven (12-factor). Never hard-code `localhost`, ports or hostnames in code.
