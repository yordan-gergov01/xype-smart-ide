# Local development stack

`deploy/docker-compose.yml` runs the hub: the backend behind an edge proxy that also serves the dashboard, PostgreSQL 16
and Redis, plus Prometheus, Grafana and the OpenTelemetry collector in the
`observability` profile. Design: ADR-0034, ADR-0011, ADR-0045.

## Once, after the factory pivot (2026-12-16)

The old concept's volumes, users and certificates are gone from the stack. A machine that
ran it before needs this once; it deletes local data only:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env down -v --remove-orphans
```

```bash
docker volume rm xype_rabbitmq_data xype_ollama_data
```

Then remove the `KEYSTORE_*`, `RABBITMQ_*`, `KEK_*`, `OLLAMA_*` and `EMBEDDING_*` lines
from `deploy/env/.env`, and delete `deploy/certs/keystore` and `deploy/certs/rabbitmq`.
The new migration baseline cannot upgrade an old database, so `down -v` is required.

## Prerequisites

- Docker Desktop with Compose v2, running whenever you commit: the gitleaks pre-commit hook runs in a container.
- The default stack (Postgres, Redis, backend, edge proxy) is limited to 1 GiB, so it
  runs next to the IDE and the Claude Code processes on an 8 GB machine; a unit test keeps
  it that way.

## Start

```bash
cp deploy/env/.env.example deploy/env/.env
```

Create the dev CA and the services' certificates (ADR-0036). It writes into
`deploy/certs/`, which Git ignores:

```bash
python tools/server_tool.py python -m devtools.dev_ca
```

Every hop is TLS only, and the stack does not start without these files.

Generate the keys once (ADR-0014) and paste each value into `deploy/env/.env`. The
stack refuses to start while `AUTH_SIGNING_KEY_CURRENT` or `AUTH_PEPPER_CURRENT` is empty:

```bash
python tools/server_tool.py python -m backend.admin_cli new-key signing-1
```

```bash
python tools/server_tool.py python -m backend.admin_cli new-key pepper-1
```

Change every `dev-only-change-me-*` value before any shared use, then:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env up -d
```

With dashboards:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env --profile observability up -d
```

Check health. Prometheus and Grafana sit on the `ui` network, which also has outbound
access; nothing that handles job data does.

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env ps -a
```

The first `up` builds the backend image from `server/` and the edge image with the
dashboard (add `--build` after changes in `server/`, `clients/webview-ui/`,
`packages/design-tokens/`, `package-lock.json` or `deploy/docker/edge/Dockerfile`).

| URL | What |
|---|---|
| `https://localhost:8000/` | The dashboard (below) |
| `https://localhost:8000/healthz` | Backend liveness (through the edge proxy, HTTPS only; port `BACKEND_PORT`) |
| `http://127.0.0.1:3001` | Grafana (observability profile; `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD`) |
| `http://127.0.0.1:9090` | Prometheus (observability profile); scrapes the backend's `/metrics` |

The edge proxy serves only the dashboard, `/healthz` and `/api/v1/`. Readiness (200, or 503 naming the
unavailable dependency) and metrics stay inside the stack:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env exec backend python -c "import ssl, urllib.request as u; print(u.urlopen('https://127.0.0.1:8000/readyz', context=ssl.create_default_context(cafile='/certs/ca.crt')).read().decode())"
```

 To export traces, set
`OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318` and start with the
observability profile. If port 8000 is taken by another project, set `BACKEND_PORT`.

The backend has no route outside the stack (internal networks only); the edge proxy is
the only container on the network with the published API port. PostgreSQL, Redis
and the backend publish no ports. Reach them with
`docker compose ... exec`, for example:

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env exec postgres sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

## The dashboard

Open `https://localhost:8000/` and sign in with a client id and secret (next section).

The browser warns first, because it does not know the dev CA, and the CA must not go into
the OS trust store (ADR-0036). Before you continue, open the certificate from the warning
page and compare the certificate's SHA-256 fingerprint (not the public key's; ignore case and
colons) with the one this prints:

```bash
python -c "import hashlib, pathlib, ssl; print(hashlib.sha256(ssl.PEM_cert_to_DER_cert(pathlib.Path('deploy/certs/edge/tls.crt').read_text())).hexdigest())"
```

If they differ, do not type the secret. The proxy may still serve a certificate from before
a renewal: run `up -d --force-recreate edge` and compare again. If they still differ,
something else answers on the port. The
warning comes back after a certificate is renewed; compare again.

The dashboard's development server needs no such step: it checks the hub's certificate
against the dev CA itself (`clients/webview-ui/README.md`).

In the IDE, run `XYPE: Open Dashboard`. Set the hub in your user settings first (a project's
settings are ignored), with the full path of the dev CA. Copy `ca.crt` out of the repository
first, so that nothing that runs in the project can replace it:

```json
"xype.hub.url": "https://localhost:8000",
"xype.hub.caFile": "C:\\Users\\<you>\\.xype\\hub-ca.crt"
```

The IDE keeps the client id and secret, encrypted, until you sign out (ADR-0054).

## Client credentials

An admin creates one client per developer (ADR-0014). The secret is printed once; hand
it over a private channel.

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env exec backend python -m backend.admin_cli create-team "Web"
```

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env exec backend python -m backend.admin_cli create-client --team "Web" --email dev@example.com --name "Dev One"
```

`disable-client <client_id>` stops logins and refreshes, and
`rotate-secret <client_id>` issues a new secret. Both revoke the user's refresh tokens;
access tokens already issued expire within 15 minutes.

| Rotate | How |
|---|---|
| Signing key | Move the current value to `AUTH_SIGNING_KEY_PREVIOUS`, set a new `AUTH_SIGNING_KEY_CURRENT`, restart. Remove the previous key after 15 minutes. |
| Pepper | Move the current value to `AUTH_PEPPER_PREVIOUS`, set a new `AUTH_PEPPER_CURRENT`, restart. Secrets and refresh tokens hashed under the previous pepper keep working. Removing it forces those clients to log in again with a rotated secret, and silences webhooks made under it: make [new ones](jira.md) before. |

## TLS and the dev CA

`devtools.dev_ca` creates one CA (`deploy/certs/ca.crt`, key `ca.key`) and one
certificate per TLS server: `edge`, `backend`, `postgres`, `redis`. Each
service mounts only its own directory at `/certs`, and the CA key is never mounted. The
CA's name constraints let it issue only for these names and `localhost` (IP names are not
constrained; ADR-0036).
On Windows, file modes do not protect the keys: keep the checkout under your user profile,
or restrict the folder with `icacls deploy\certs /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`.

| What | How |
|---|---|
| Call the API from the host | `curl --cacert deploy/certs/ca.crt https://localhost:8000/healthz`. On Windows also pass `--ssl-no-revoke`, because the dev CA has no revocation list. |
| Let a client trust the CA | Point it at `deploy/certs/ca.crt`. Do not import it into the OS store; trust it for XYPE connections only. |
| Renew certificates | Leaves are valid for 90 days. Re-run the generator: it renews leaves with fewer than 30 days left and keeps current ones. Then restart the stack (`docker compose ... up -d --force-recreate`). |
| Replace the CA | Run with `--rotate-ca`, for example after a leaked key or 2 years on. It issues every leaf again; restart the stack and re-trust `ca.crt` wherever you added it. |

A plaintext client is refused by every store: Postgres rejects non-TLS connections in
`pg_hba.conf`, and Redis has no plaintext listener.

## Stop and reset

```bash
docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env down
```

`down -v` also deletes the volumes (database, metrics, Grafana). Database credentials
are applied only when the volume is first created, so after changing a `POSTGRES_*` value
run `down -v`. The same holds for `GRAFANA_ADMIN_*`; to keep the database, remove only
that volume: `docker volume rm xype_grafana_data`.

## Database schema

The one-shot `migrate` service applies the Alembic migrations with the schema owner
role (`POSTGRES_OWNER_*`) and exits with code 0; the backend starts after it and
connects with the runtime role (`POSTGRES_APP_*`), which cannot change the schema.

## Memory

Measured with `docker stats --no-stream` (Docker Desktop, CPU only):

| Service | Limit | Measured |
|---|---|---|
| postgres (empty) | 384 MiB | 37–54 MiB |
| redis | 96 MiB | 9 MiB |
| backend (idle) | 256 MiB | 76 MiB |
| edge (nginx, serving the dashboard) | 32 MiB | 13 MiB |
| **Default stack** | **768 MiB** | **≈ 0.13–0.15 GiB** |
| grafana | 512 MiB | 258–314 MiB (thrashed at a 256 MiB limit on first start) |
| prometheus | 256 MiB | 49 MiB |
| otel-collector | 128 MiB | 54 MiB |
| **Observability profile** | **896 MiB** | **≈ 0.36–0.42 GiB** |

## Troubleshooting

- A service exits with `/certs/tls.crt is missing`, or nginx or uvicorn cannot load a
  certificate: the dev CA was not created. Run the generator, then `docker compose ...
  up -d`. On Docker Desktop, compose creates an empty directory for a missing bind
  source: `deploy/certs/<service>/`, and even `deploy/certs/ca.crt`. The generator fills
  the service directories and replaces an empty `ca.crt` directory with the file.
- `certificate verify failed` or `SEC_E_UNTRUSTED_ROOT` from a host client: pass
  `deploy/certs/ca.crt` as the CA. After `--rotate-ca`, restart every service so none
  still serves a certificate from the old CA.
- `migrate` fails with `Can't locate revision`: the database volume is from before the
  pivot. Run the one-time steps at the top of this runbook.
