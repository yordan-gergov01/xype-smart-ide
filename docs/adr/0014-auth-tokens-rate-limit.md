# 0014 — Auth: admin-issued client credentials, short-lived access tokens, rotating refresh tokens, per-user rate limit

- Status: Accepted (approved by the project owner on 2026-11-29)
- Date: 2026-11-10
- Revised: 2026-12-16 for the factory pivot (ADR-0040); 2026-12-24, the IDE does not store its refresh token (ADR-0054)
- Deciders: project owner
- Brief reference: §2.5, §5

## Context and problem statement

The IDE, the spine and the dashboard call REST routes under `/api/v1` on the hub. The hub must know who is calling, refuse unknown or disabled users, and limit each user to 200 requests per minute by default. The owner decided (Q11, 2026-11-10) that an admin creates client credentials per developer, and that SSO (Google Workspace, Entra ID) may come later. Processes stay stateless (brief §7, rule 03).

## Decision drivers

- Stateless backend replicas: checking a token must not need a database round trip on every message.
- Revocation within minutes when a developer leaves or a laptop is lost.
- A stolen refresh token stops working once it has been reused.
- Several IDE windows of one developer work side by side.
- OIDC can be added without changing the clients' token handling.
- No secret is stored in clear, on the server or on the client disk. Nothing about the request body is logged (ADR-0011).

## Considered options

1. **Signed short-lived access tokens (JWT, EdDSA) plus opaque rotating refresh tokens per window, stored as HMACs.**
2. Opaque access tokens looked up in Redis on every call.
3. Long-lived API keys per developer, with no refresh.
4. OIDC from the start, with an external identity provider.

## Decision outcome

Chosen option: **1**, because it keeps the hot path local (one signature check) while revocation stays bounded by the access-token lifetime and is immediate for refresh.

### Credentials

- An admin runs a backend CLI (`create-client`, `disable-client`, `rotate-secret`). It creates a `users` row with `client_id` and a random 256-bit `client_secret`, and prints the secret once.
- The secret is stored as `HMAC-SHA256(pepper, secret)` with the pepper id (`users.client_secret_hash`). A slow password hash adds nothing for a 256-bit random secret, and would make the login endpoint a CPU target.
- The admin dashboard (Phase 7) calls the same service.
- The extension keeps `client_id` and `client_secret` in VS Code `SecretStorage` (encrypted, with a key from the system), never in settings or files. Its tokens stay in memory: windows share that storage, and a refresh token used twice ends the session (ADR-0054).

### Endpoints

- **`POST /api/v1/auth/token`** takes `{client_id, client_secret}` and returns `{access_token, refresh_token, expires_in}`.
  - The error is the same fixed error for an unknown id, a wrong secret and a disabled user.
  - The comparison uses `compare_digest`, with a dummy hash for unknown ids.
  - Each call starts a new **token family** (one per IDE window).
- **`POST /api/v1/auth/refresh`** revokes the presented token and issues a new pair in the same family.
  - Revocation is atomic: `UPDATE … SET revoked_at = now() WHERE token_hash = :h AND revoked_at IS NULL RETURNING …`, so two concurrent refreshes cannot both succeed.
  - Presenting an already-revoked token revokes the whole family. The event is logged with the user id and family id only.

### Access token

- A JWT signed with Ed25519, lifetime 15 minutes (`AUTH_ACCESS_TTL_S`).
- Claims: `iss`, `aud = xype-gateway`, `sub` (user id), `team`, `role`, `fam` (family id), `iat`, `exp`, `jti`.
- The header's `kid` is resolved only against the local key set (`AUTH_SIGNING_KEY_CURRENT`, `AUTH_SIGNING_KEY_PREVIOUS`). The `jku`, `x5u` and `jwk` headers are ignored.
- The algorithm is pinned to EdDSA per key, and `none` and every other algorithm are refused.
- `iss`, `aud` and `exp` are checked with 30 seconds of clock skew.
- Keys come from the environment now and from Docker secrets before hosting (plan §3).

### Refresh token

- An opaque random 256-bit value, valid for 30 days of inactivity (`AUTH_REFRESH_TTL_S`). A family also has an absolute limit of 90 days, after which the client must log in again.
- It is stored as `HMAC-SHA256(pepper, token)` in `refresh_tokens.token_hash`. A new `family_id` column is added in slice 5.
- Revoked rows are kept until `expires_at`, so reuse can still be detected.
- Peppers (`AUTH_PEPPER_CURRENT`, `AUTH_PEPPER_PREVIOUS`) are checked current first, then previous. Retiring a pepper forces the affected clients to log in again.

### Revocation window

Access tokens are not checked against a revocation list. After a refresh-token reuse, `disable-client` or `rotate-secret`, the refresh tokens are revoked at once (the family's after a reuse, all of the user's after an admin action), but access tokens already issued stay valid until they expire (at most 15 minutes, `AUTH_ACCESS_TTL_S`). This is an accepted trade-off: the hub holds metadata only (ADR-0045), and the window is short. A denylist in Redis is the planned answer if the hub ever holds more.

### OIDC-ready seam

`CredentialVerifier` (in `services/auth`) turns a credential into a `Principal` (user id, team, role). The first adapter checks client credentials. An OIDC adapter would check an identity provider's ID token instead and map it to the same `Principal`. Our own token issuer stays unchanged.

### Rate limits

- **Per user.** One Redis-backed limiter, using GCRA in a single Lua script (atomic, one round trip).
  - The default is 200 requests per minute (`RATE_LIMIT_PER_MINUTE`).
  - Each REST call counts once.
  - A refused request gets `429` with `Retry-After`.
  - The key holds the user id only, never a token.
- **Unauthenticated.** Token and refresh attempts are limited per source IP, plus a backoff per `client_id` after failures. The backoff slows guessing. Its trade-off: someone who knows a `client_id` can keep that client's *new* logins refused for as long as they keep failing, while windows that are already logged in keep refreshing (implementation notes).

### Implementation notes (Phase 2 slice 5a)

- **Formats.** `client_id` is `xc_` plus 16 hex characters; the secret is `xcs_` plus 43 base64url characters (256 bits); the refresh token is `xrt_` plus 43 base64url characters. The prefixes let people and secret scanners recognise a leaked value. `users.client_secret_hash` is `<pepper id>$<hex HMAC>`. A refresh token is stored as the hex HMAC under the current pepper; on refresh, the hashes under every configured pepper are tried.
- **Keys** come from the environment as `<id>:<32 bytes, base64url>` (`python -m backend.admin_cli new-key <id>`). Values with fewer than 8 distinct bytes are refused, and `.env.example` ships no placeholder.
- **`GET /api/v1/auth/me`** returns the principal, so the extension can check its credentials. It is the first authenticated route and counts against the per-user limit.
- **Concurrent refresh.** Within one family, the second of two concurrent refreshes sees a revoked token and revokes the family, so both callers must log in again. That is the price of reuse detection. Each IDE window has its own family, so windows never trip it.
- **Family limit.** `refresh_tokens.family_expires_at` is copied onto every token of a family, so the 90-day limit holds even after older rows are deleted.
- **Rate limits.**
  - The GCRA script takes "now" from the backend's clock, so tests control it. Replica clocks must be NTP-synchronised.
  - Failed logins count per `client_id`: 10 per minute (`AUTH_LOGIN_FAILURES_PER_MINUTE`), after which the client waits about 6 seconds per extra failure. Successful logins never count. The bucket key is an HMAC of the client id, not the id itself. An attacker who knows a client id can hold off that client's new logins while the attack lasts (the edge allows 30 attempts per minute per IP); open windows keep refreshing, and the client id alone grants nothing. Keying on the client IP as well needs the edge to forward it, which is a hosting-time change.
  - Per-IP limits sit in the edge proxy (30 per minute, burst 10, on `/auth/token` and `/auth/refresh`), because the backend sees only the proxy's address.
- **Redis ACL.** The backend's user may call `EVALSHA` and `SCRIPT LOAD`; no pub/sub.
  - Loading and running a script is as powerful as `EVAL`, but every `redis.call` inside it is checked against the same ACL (commands and `xype:` keys), so a script gains nothing. A test proves it.
  - What remains is a CPU-bound script blocking Redis, which only an attacker who already runs code in the backend could load. Preloading Redis Functions at start instead is an option before hosting.
  - Redis evicts with `allkeys-lru`, so under memory pressure a limiter bucket could be evicted, which fails open for that key. The limiter's keys are tiny and short-lived; the eviction policy is a follow-up before hosting (plan §3).
- **Refresh locking.** Every rotation and every revocation of a user's tokens, and the first token of a login, first locks that user's `users` row. Without it, revoking a family could miss the token a concurrent rotation was inserting. A login inserts its first token only if, under that lock, the user is still active and still has the secret hash the login was verified against, so a login that verified an old secret just before `rotate-secret` cannot keep a family. `rotate-secret` changes the hash and then revokes. If the revocation fails the CLI reports an error, and running it again is safe.
- **Admin revocations.** After `disable-client` or `rotate-secret`, each open window's next refresh presents a token that was already revoked, so it takes the reuse path (`auth.refresh.reused`, family revoked again). The outcome is the same; the warning is expected after an admin action.
- **Access-token time.** Issuing and verifying both use the injected clock, so expiry is tested without waiting; `exp` and `iat` are checked against it with 30 seconds of skew. `AUTH_ACCESS_TTL_S` is capped at 900 seconds, so the 15-minute promise holds.
- **Errors.** Every failure has a fixed JSON body (the edge proxy's own 429 too): `invalid_credentials`, `invalid_token` (with `WWW-Authenticate: Bearer`), `rate_limited` (with `Retry-After`), `unavailable` (503) and `invalid_request`. The 422 body never repeats the rejected input; FastAPI's default would echo the client secret. Token responses carry `Cache-Control: no-store`.
- **Library.** PyJWT 2.15.1 with `cryptography`. The `kid` header is resolved only against the local keys, the algorithm is pinned to EdDSA, and `iss`, `aud`, `sub`, `team`, `role`, `fam`, `iat`, `exp` and `jti` are all required.

### Consequences

- Good: verifying a token is a local signature check. Replicas share no state beyond Redis for rate limits.
- Good: SSO later means one new `CredentialVerifier` adapter; clients keep the same token handling.
- Good: each window has its own family, so concurrent refreshes in two windows never trip reuse detection.
- Bad: a revoked user keeps a valid access token for up to 15 minutes (see Revocation window).
- Bad: one new dependency on the server (a JWT library; Ed25519 and HMAC come from the `cryptography` library), named and justified in slice 5.
- Bad: Redis becomes required for every request. If Redis is down the backend fails closed with `503`, not open.

### Confirmation

Slice 5 tests:
- an expired, wrongly signed, wrong-`aud`, unknown-`kid`, `alg=none` or `jku`-carrying token is refused;
- a disabled user cannot log in or refresh;
- refresh rotates, two concurrent refreshes give one success, and reusing an old token revokes the family;
- two families of one user refresh independently;
- request 201 within one minute is refused;
- no secret or token appears in logs, traces, Redis keys or the database (privacy test).

## Pros and cons of the options

### 2. Opaque access tokens in Redis

- Good: instant revocation.
- Bad: a Redis lookup on every message, and one more store holding bearer secrets.

### 3. Long-lived API keys

- Good: simplest.
- Bad: a leaked key works until someone notices; there is no rotation and no path to OIDC.

### 4. OIDC now

- Good: no credentials of our own to manage.
- Bad: no identity provider is chosen (Q11), and it cannot be tested locally without an external account.

## More information

- ADR-0045 (hub), ADR-0010 (settings), ADR-0011 (metadata-only logs).
- Schema: `users`, `refresh_tokens` in `server/common_lib/models/tenancy.py`. `refresh_tokens.family_id` arrives in slice 5.
