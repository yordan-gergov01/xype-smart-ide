# 0034 — Local stack: compose networks, least privilege and memory limits

- Status: Accepted (approved by the project owner on 2026-11-29)
- Date: 2026-11-07
- Revised: 2026-12-16 for the factory pivot (ADR-0040); 2026-12-24, the edge proxy serves the dashboard (ADR-0051)
- Deciders: project owner
- Brief reference: §2.5, §6, §7

## Context and problem statement

The hub runs on an 8 GB machine next to the IDE and up to three Claude Code processes. It holds accounts, tokens and job metadata, so who can reach whom matters even locally. template_core already enforces its communication rules with Docker networks and least-privilege roles.

## Decision drivers

- Same approach as template_core (ADR-0006).
- Least privilege by default; checked by a test, not by review.
- A small default stack: at most 1 GiB.

## Considered options

1. **One internal network per relationship, hardened containers, memory limits, a test that checks them.**
2. One default network, hardening by convention.

## Decision outcome

Chosen option: **1**.

- **Networks**: `data` (internal: Postgres, Redis), `api` (internal: edge proxy and backend), `telemetry` (internal: collector, Prometheus, the backend), `ui` (only Prometheus and Grafana, to publish their ports), `edge` (only the edge proxy, to publish the API port). A test fails if any other service joins a network with outside access.
- **Ports**: only the edge proxy (API and dashboard), Prometheus and Grafana publish ports, all on `127.0.0.1`.
- **Edge proxy**: the backend joins internal networks only and has no route out. A published port needs a non-internal network, so an nginx edge proxy (`nginxinc/nginx-unprivileged`, 32 MiB) is the only service on `edge` and forwards to the backend over `api`. It allows only `/healthz`, `/api/v1/` and the dashboard (everything else, including `/readyz` and `/metrics`, is 404), has no access log, logs errors only at `crit` (nginx error lines repeat the query string), keeps bodies in memory and drops client trace headers. Turning off masquerading on a bridge network was tried first: Docker Desktop still routes such a network to the internet (verified), so it is not a control.
- **Dashboard**: the edge proxy serves the dashboard's build at `/` and `/assets/`, on the API's own origin, because the hub allows no other. The backend could serve it too, but the edge already ends TLS, sets headers and has a cheap static file server, and the backend stays an API. The files are built inside the edge image from the locked dependencies, without install scripts, and belong to root. The build context is the repository root, with an allow-list in `Dockerfile.dockerignore`. Every answer the proxy forwards or serves, except its own 429, carries the page's content security policy with `frame-ancestors 'none'`, `nosniff` and `no-referrer`. No `Strict-Transport-Security`: it would cover every port of `localhost`. HTTP/2 is on, because each open dashboard holds one connection for its stream; 32 requests at a time per connection and bodies of at most 128 KiB, the backend's own limit, keep one connection from filling the proxy's memory; the number of connections has no limit, which is enough for a port on loopback only.
- **Every container**: image, or the base images of a built one, pinned by tag and digest, a non-root user, read-only root filesystem, `cap_drop: ALL` with no capabilities added, `no-new-privileges`, a memory limit and a healthcheck (except the collector, which has no shell, and the one-shot migrate job). Named volumes are seeded with the image's ownership, so Postgres needs no root entrypoint.
- **Memory**: the default services (Postgres, Redis, backend, edge proxy) stay within 1 GiB together; observability sits behind a compose profile.
- **PostgreSQL 16** (official image): a non-superuser owner role owns the database, the app role cannot change the schema (ADR-0035); passwords reach psql through `\getenv`, never a command line.
- **Redis**: a cache only. Config rendered into a tmpfs (password, no persistence, `maxmemory 64mb` LRU); the backend's ACL user may run read, write and connection commands on keys under `xype:`, plus `EVALSHA` and `SCRIPT LOAD` for the rate limiter; no pub/sub.
- **Backend and edge proxy**: `pids_limit`, and `/tmp` tmpfs with `noexec,nosuid,nodev`.
- **TLS** (ADR-0036): the edge proxy publishes HTTPS only (container port 8443) and verifies the backend's certificate; the backend, Postgres and Redis have no plaintext listener. Each service mounts only its own certificate directory from `deploy/certs/` read-only; the CA key is never mounted.
- **Grafana**: telemetry, update checks, sign-up, anonymous access, external snapshots, Gravatar and the plugin admin are off.
- `tests/integration/test_edge.py` builds the edge image and checks what it serves, forwards and refuses. `tests/unit/deploy/test_compose.py` checks pinning, hardening, non-root users, no added capabilities, loopback-only ports, which services may reach outside networks, the collector's `basic` verbosity, the memory budget and that `.env.example` and the compose file name the same variables.

### Consequences

- Good: nothing outside the stack reaches the stores; one test guards the rules.
- Bad: the OTel collector image has no shell, so it has no container healthcheck; Prometheus scrapes it instead.
- Bad: debugging the stores from the host goes through `docker compose exec`.
- Bad: one more container (the edge proxy) in the request path.
- Bad: a dashboard change needs a new edge image, and the first build downloads a Node image.
- Bad: `ui` is a normal bridge network, so Prometheus and Grafana have outbound access; neither handles job data. Removing it is to be tried for hosting.

### Confirmation

`docker compose ... up -d` reports every service healthy; the compose test passes in CI.

## More information

- Runbook: `docs/runbooks/local-dev.md`.
- template_core `docs/DECISIONS.md` D-001, D-002, D-015.
