# 0015 — Client-side crypto: AES-256-GCM per-session keys, X25519 key exchange, KEK-wrapped keys, decryption in the indexer

- Status: Accepted (deviation from brief §3.4.3 for the indexing path, approved by the project owner on 2026-11-29)
- Date: 2026-11-10
- Deciders: project owner
- Brief reference: §3.4.2, §3.4.3, §3.4.7, §3.7

## Context and problem statement

Code leaves the client only as AES-256-GCM ciphertext (`EncryptedPayload`, ADR-0013). The server must decrypt it in memory to embed it, and later (Phases 4–5) to build prompts. Three questions need an answer: how a key reaches both sides, where the key lives while queued work waits, and which process decrypts.

Constraints:
- Rule 07: no plaintext code in Postgres, Redis, RabbitMQ, disk, logs or traces. A key stored next to its ciphertext counts as plaintext.
- Workers have no database access (ADR-0006).
- The first index of a large workspace takes hours on CPU (R7), so it must be queued and resumable.

The owner chose decryption in the indexer worker (2026-11-10). This **deviates from brief §3.4.3** ("in-memory decryption" at the gateway) for the indexing path only: the gateway still decrypts in memory for completion and chat (Phases 3–4), while chunks being indexed are decrypted by the embedding engine (brief §3.4.7). The owner approved the deviation on 2026-11-29.

## Decision drivers

- No single store holds both a usable key and the ciphertext it opens.
- Embedding runs off the gateway, asynchronously, resumable after a crash.
- Keys are short-lived, scoped to one user's session and to the repositories that user's team may access; rotation is routine and enforced by the server.
- The design works the same locally and hosted. KMS can replace the environment KEK later.

## Considered options

1. **The indexer worker decrypts.** Ciphertext travels through RabbitMQ; the session key is stored in Redis, wrapped under a key-encryption key (KEK) that only the backend and the indexer hold.
2. The gateway decrypts and calls the embedder in-process, with no broker hop.
3. The backend sends the key with the job, wrapped under the KEK, inside the same broker message.

## Decision outcome

Chosen option: **1**.

### Authorization

The gateway authorizes every `repository_id` in every message (`Hello`, Merkle sync, `ChunkUpload`, searches) against the principal's team, and refuses the message with `StreamError.CODE_INVALID_REQUEST` otherwise. The gateway, not the client, writes `user_id`, `team_id` and `repository_id` into each queue message. Each slice that adds a message adds a cross-team negative test.

### Key exchange

`POST /api/v1/auth/session-key` is authenticated, runs over TLS, and has its own limit of 10 calls per minute per user. A user holds at most 8 active session keys; minting a ninth revokes the oldest.

1. The client generates an ephemeral X25519 key pair and sends its public key with the ids of the repositories it wants to use.
2. The server generates a random 256-bit session key and a `key_id` (UUIDv7), bound to the caller's user id and token family (`fam`, ADR-0014).
3. It computes the X25519 shared secret and refuses an all-zero result. It derives the wrapping key as `HKDF-SHA256(shared, salt = key_id, info = "xype session-key v1" ‖ client_pub ‖ server_pub ‖ user_id)`.
4. It returns `{key_id, server_public_key, wrapped_key, expires_at}`, where `wrapped_key` is AES-256-GCM of the session key under the wrapping key with AAD `"session" ‖ key_id`. The same response carries the HMAC keys of the requested repositories that the team may access, each wrapped with AAD `"repo-hmac" ‖ repository_id ‖ hmac_key_id` (ADR-0016). The REST shape in `session.proto` gains these fields in slice 5.
5. The client unwraps the keys and keeps them in memory only, never on disk. It names the key in `Hello.session_key_id`.

This layer keeps the session key out of passive records on the path, such as edge-proxy request logs and captured traffic after TLS termination. It does **not** protect against an active party that terminates TLS and swaps the server's public key. TLS with the CA the client trusts is the protection there. Signing `server_public_key` with a long-term server key pinned in the client is a hosting-time option.

### Directional keys and nonces

- Both sides derive `k_c2s = HKDF(session key, info = "xype payload" ‖ "c2s")` and `k_s2c` likewise with `"s2c"` (no salt). Each direction encrypts only with its own key, so a server-to-client message cannot be reflected back as client-to-server. Each side seals only in its own direction (`CryptoBox(sends=…)`), and the server's key store hands out counters only for `s2c` and records received counters only for `c2s`, so one (key, nonce) pair is never used by both sides.
- The nonce is 4 zero bytes followed by a 64-bit counter, per direction and per key. The receiver keeps the highest counter seen per `(key_id, direction)`: the server in the key store, the client in memory. It refuses any counter that is not higher. One stream is ordered, so this replaces an unbounded set of seen nonces.
- **One key, one stream.** A key is bound to the first stream whose `Hello` names it (its `session_id`) and is refused on any other stream, so two windows or two gateway replicas can never encrypt under the same key. After a reconnect the client mints a new key.
- The server allocates its `k_s2c` counters with an atomic `INCR` on `xype:skc:<key_id>:s2c` in the key store before each encryption, never from process memory, so a replica restart cannot reuse a nonce. A received counter is recorded only after the payload authenticated, so a forged high counter cannot use up the window.
- The server enforces a maximum key age of 12 hours and at most 2^24 encryptions per direction, and refuses payloads under a key past either limit. The client asks for a new key before then, or on reconnect.

### Encodings

Every concatenation `a ‖ b ‖ …` in this ADR (HKDF `info`, wrap AADs, payload AAD) uses ADR-0016's `frame()`: each field is preceded by its 4-byte big-endian length, so the shared test vectors are unambiguous.

### AAD

The AAD is the framed encoding of these fields:

`version ‖ direction ‖ key_id ‖ message_id ‖ request_id ‖ field_number ‖ repository_id ‖ obfuscated_file_id ‖ chunk_hash ‖ line_start ‖ line_end ‖ leaf_node_id`

Version `2` (slice 7b) appends `leaf_node_id`, the Merkle leaf's position id and the key of the stored row (ADR-0020), so a ciphertext cannot be moved to another leaf either. No client used version `1`.

Fields that a message has no use for are empty strings, and unused integer fields encode as `0`. Binding the `ChunkRef` stops a ciphertext from being moved to another chunk or repository. The receiver rebuilds the AAD from the plain fields and never trusts the `aad` bytes it was sent. The GCM tag, and therefore the AAD, can only be checked with the key, so the gateway checks the plain envelope fields and the indexer verifies the tag when it decrypts.

### Server-side key storage

- **A separate key store.** The shared Redis evicts (`allkeys-lru`, 64 MiB) and sits on the `data` network with Postgres (ADR-0034), so it cannot hold key material, and workers may not join `data`. Session keys therefore live in a second Redis instance, `keystore`:
  - `maxmemory-policy noeviction`, no persistence, about 32 MiB;
  - on its own internal network `keys`, which only `backend` and `indexer` join;
  - a restart is a key rotation: clients mint a new key, queued chunks fail to decrypt, go to the DLQ and are re-uploaded on the next sync.
- Key `xype:sk:<key_id>` holds one JSON record (key id, user, family, creation time, `kek_id`, wrap nonce, wrapped key) with `AES-256-GCM(KEK_session, session_key, aad = "session-kek" ‖ key_id ‖ user_id ‖ family_id ‖ created_at ‖ kek_id)`, so no field of the record can be changed or the record moved to another key's slot unnoticed. `KEK_session = HKDF(KEK, info = "xype kek" ‖ "session-keys")` and the repository subkey uses `"repo-keys"`, so session keys and repository keys (ADR-0016, in Postgres) are wrapped under different subkeys. A key is never overwritten (`SET NX`); every write is one Lua script. The revoke script builds key names from the index it reads, which needs a single Redis node, not Redis Cluster (the `keystore` is one small node by design).
- Key `xype:skb:<key_id>` holds the stream the key is bound to.
- Key `xype:skn:<key_id>:c2s` holds the highest received counter: one integer, not a set. Every per-key entry takes the key's remaining TTL.
- Sets `xype:sku:<user_id>` and `xype:skf:<family_id>` list a user's and a token family's key ids. Disabling a user deletes all of the user's keys; refresh-token reuse (ADR-0014) deletes the keys of that family only. Queued work under a deleted key stops decrypting.
- The TTL is 24 hours (`SESSION_KEY_TTL_SECONDS`): a working day plus queued jobs that outlive the stream. The 12-hour maximum age is checked against `created_at` by the gateway (slice 5).
- The KEK is 256 bits. It comes from the environment (`KEK_CURRENT`, `KEK_PREVIOUS`, each with an id), moves to Docker secrets before hosting and to a KMS later (plan §3a). Compose gives it to `backend` and `indexer` only. Rotation re-wraps the stored keys, and `KEK_PREVIOUS` is removed once nothing is wrapped under it. The procedure goes into `docs/runbooks/key-rotation.md` in slice 3.
- ACLs on `keystore`: the backend's user may read and write `xype:sk*`, with no channels. The indexer's user is `-@all +get %R~xype:sk:*`: one command, one key pattern, no `SCAN` or `KEYS`.

### Indexing flow

Sequence diagram: `docs/flows/context-awareness.md`.

1. The gateway checks a `ChunkUpload`'s plain fields: principal, repository authorization, `key_id` ownership, key age and use count, nonce counter.
2. It publishes the ciphertext, the `ChunkRef`s and the AAD inputs (message id, request id, field number, direction) to the `index.chunks` quorum queue on a new exchange `xype.index`, with a message TTL no longer than the key's remaining TTL. This extends ADR-0004: `index.chunks` and `index.vectors`, each with a `.dlq` partner on `xype.index.dlx`.
3. The indexer fetches and unwraps `xype:sk:<key_id>`. It rebuilds the AAD, decrypts into `SecretBytes`, runs the server-side scrubber check (ADR-0019), embeds, and wipes the plaintext and the unwrapped key.
4. It publishes only vectors, `ChunkRef`s, the repository id and the model id and version to `index.vectors`.
5. A backend consumer settles each result against the Merkle tree (ADR-0018, amended in slice 8c2): a vector is stored only for a leaf still `pending` with the result's hash and file, with the leaf's own metadata; anything else writes nothing and is dead-lettered `not_pending`.

A chunk that fails the server scrub re-check is not embedded. It is reported back as rejected and counts as settled for the Merkle sync (ADR-0018, ADR-0019). A chunk whose key has expired, or whose tag fails to verify, goes to the dead-letter queue with a fixed reason. Dead-lettered messages hold ciphertext only and expire with their key (at most 24 hours); after that they could not be decrypted anyway. The client re-uploads the chunk on the next Merkle sync.

### Consequences

- Good: RabbitMQ holds ciphertext without its key, and Redis holds keys without ciphertext. Reading code needs both stores plus the KEK.
- Good: embedding scales and fails independently of the gateway; the first index resumes from the queue.
- Bad: the backend's or indexer's configuration (KEK, Redis and AMQP credentials) is enough to decrypt everything queued for up to 24 hours. Protecting that configuration (Docker secrets, KMS) is part of hosting (`docs/privacy.md`).
- Bad: the indexer needs read access to the key store (`GET xype:sk:*` only). This widens the "workers have no store access" rule (ADR-0006, rule 03) for this one worker and this one store. It still has no Postgres access and does not join `data`.
- Bad: one more container (`keystore`, about 32 MiB) and one more network, within the ≤ 4 GB budget (re-measured in slice 8).
- Bad: more moving parts (`index.chunks` → indexer → `index.vectors` → backend consumer), and queued work must finish within the key TTL.
- Bad: wiping is best effort in Python (`common_lib/secret_bytes.py`). The crypto library and the model-server request create copies that cannot be zeroed.
- Bad: the server needs a crypto library for AES-GCM, X25519 and HKDF, chosen in slice 3. The client uses Node's built-in `crypto` and adds none.

### Confirmation

- The Python and TypeScript implementations check shared test vectors for the key derivation, the directional keys, the AAD encoding and AES-GCM (slices 3 and 9).
- Unit tests for `CryptoBox` and the key functions, and the `KeyStore` contract suite against its fake and against Redis. They refuse a second stream under one key, and they refuse: a wrong AAD, a moved ciphertext (other `ChunkRef`), a reflected message, a foreign `key_id`, a repeated or lower nonce counter, an expired or over-used key, and an all-zero shared secret.
- Cross-team negative tests for every message that names a repository.
- After indexing, a privacy test scans RabbitMQ messages, Redis values and logs (slice 8): no plaintext and no unwrapped key.
- ADR-0034's compose test asserts that only `backend` and `indexer` receive the KEK and join `keys`, that the indexer does not join `data`, and that `keystore` uses `noeviction`. A test checks the indexer's ACL.

### Implementation notes (slice 8c3b)

- **Gateway.** `ChunkUpload` on the `Session` stream (`backend/grpc/upload.py` at the edge, `backend/services/indexing/upload.py` for the rules). The gate counts the message against the rate limit, checks the key's age and binding, and checks the upload's repository and every nested `ChunkRef.repository_id` against those authorised at Hello. The service refuses, before it spends a counter or publishes anything, a nested ref of any other repository than the upload's (`repository not accessible`; cross-team test), a payload under another key than the stream's, a leaf named twice, more than 256 chunks or none, a nonce that is not a counter nonce, and counters that do not strictly rise in message order.
- **Only pending leaves.** The chunks are checked in one read (`MerkleIndex.pending`) against leaves stored pending with the same hash and file; anything else (settled, replaced, deleted, never asked for) is left out without an error (its counter is still spent, see Nonces). A job is therefore published only after the `apply` that asked for it committed, and a client cannot spend the indexer's scan processes on chunks nobody asked for.
- **Nonces.** Every payload's counter, pending chunk or not, is advanced in the key store in message order before anything is published (`KeyStore.advance_nonce`, atomic per key and direction). A counter not above the highest seen is refused (`nonce already used`) and the upload publishes nothing, so a replayed payload never reaches the broker and two plaintexts never travel under one GCM nonce; spending the counters of left-out chunks too means none of their payloads can be replayed later. A spent counter is gone: the client encrypts again under a new one.
- **Client rules** (slice 9 tests them): the counter only ever rises, also across chunks the server left out, so no plaintext is encrypted twice under one counter, even over TLS; after a refused upload the client re-encrypts everything it still needs under new counters.
- **Job.** `ChunkJob` carries the user and team, the key id, the envelope's message id, the request id and the AAD field number 3 (`ChunkUpload.chunks`), with a message TTL of the key's remaining life in the key store (24 hours after it was minted). The publisher (`backend/messaging/chunks.py`) connects on the first upload and again after a broker failure. A broker or store failure refuses that upload (`upload could not be published now`) and the stream stays; chunks published before the failure are published again by the client's retry, and settling is idempotent, so the repeat costs a scan and an embedding but stores once.
- **Ack.** `IndexAck` means accepted for indexing (owner, 2026-11-24): `request_id` and the server's root; `indexed_chunk_ids` stays empty because the chunks settle later.

### Implementation notes (slice 8c2)

- **Consumer.** `backend/messaging/vectors.py` consumes `index.vectors` as the backend's broker user, in the backend's lifespan, again after an outage (`common_lib.messaging.consume_forever`, shared with the indexer). Each result goes through `MerkleIndex.settle`: `settled`, `already_settled` (a repeated delivery, acknowledged) or `not_pending` (dead-lettered); a vector of another model than the backend's is `wrong_model` (dead-lettered, the leaf stays pending; slice 8c3a); a body that is not a result is `malformed`; a store outage or a held lock is a retry. Metric `xype_index_results_total{outcome}`.
- **Forged or misrouted results.** Only the indexer's user can publish a result (slice 8a). Even so, a result names a repository and a leaf, and it is accepted only if that repository has that leaf pending with the same content hash under the same file; the stored row takes its file, lines and hash from the leaf, so only the vector comes from the message. A result for another repository writes nothing (unit and contract tests).

### Implementation notes (slice 8b)

- **The indexer** (`server/indexer/`, `python -m indexer.main`) consumes `index.chunks` as its own broker user. Per chunk: it reads the session key with `GET` through its key-store user (`-@all +get %R~xype:sk:*`; an integration test refuses every other command), checks that the key belongs to the job's user, rebuilds the AAD from the job's plain fields (leaf id included) and opens the payload with `CryptoBox`. A job it cannot open is dead-lettered: `malformed`, `key_unusable` (unknown, expired or another user's key) or `decryption_failed` (any bound field moved, or the tag fails).
- **Re-check** (ADR-0019): over 64 KiB is `too_large`, text that is not UTF-8 or that the scrubber cannot finish within its budget is `unscannable` (fail closed), findings are `secret_found`; each is published as `RejectedChunk` and the embedder never sees it. The scrub runs in two child processes (`indexer.scan`, slice 8c1): a scan still running after 2 s is killed and its chunk settles as `unscannable`, and a fresh child takes its place, so no scan can hold the worker. A chunk waits for a free child, at most one scan's time. The child gets the chunk over a pipe and no credentials (ADR-0019, section 3).
- **Embedding**: Ollama on the internal `models` network; an embedder outage is retried through the delay queues. A refusal of this input by the model (400, 413, 422) is `unembeddable` (a rejection, so the sync settles); any other failure (5xx, 429, a missing model, no access) or an unusable answer (not 1 024 finite numbers) is the deployment's fault and is retried, never settled. The vector goes out as `EmbeddedChunk` with the model id and version.
- **Wiping**: the session key and the plaintext are `SecretBytes`, wiped on every path, also when the consumer is cancelled mid-chunk (the message is then delivered again). The `str` the scrubber needs cannot be wiped (`common_lib/secret_bytes.py`).
- **Nonce counters stay with the gateway.** The slice-3 note to record a counter only after `open` succeeded is superseded: the indexer's key-store user may only `GET`, and retries and redeliveries hand it the same nonce again, so it could not enforce a strictly rising counter. The gateway checks and advances the counter when it accepts a `ChunkUpload` (slice 8c3b), before any tag is verified. A payload with a forged high counter can therefore use up the key; only the client that owns the stream can send it, so that is a denial of service on its own key. The use-count limit (2^24) is checked by `CryptoBox.open`.
- **Health and metrics**: `/healthz`, `/readyz` (ready while consuming and while the last chunk found its stores and the model server up) and `/metrics` on plain HTTP port 9100 inside the internal networks; they carry no payload (ADR-0036). Metrics: `xype_indexer_chunks_total{outcome}` (fixed outcomes) and `xype_indexer_chunk_duration_seconds`. Logs carry the outcome and the attempt only; spans record no exception text.
- **Memory**: the image idles at about 54 MiB of its 192 MiB limit (measured on 2026-11-17 with the broker unreachable); a 64 KiB chunk and its vector add little. Not yet measured in the full stack (R12).
- **Runtime**: a broker failure ends the consumer, which starts again after 1 s, doubling to 30 s; `/readyz` reports not ready meanwhile.

### Implementation notes (slice 8a)

- **Topology.** The broker's definitions (`deploy/docker/rabbitmq/entrypoint.sh`) declare one family per queue, `index.chunks` and `index.vectors`: the exchange `xype.index.<q>` and the quorum queue `index.<q>` (dead-letter exchange `xype.index.<q>.dlx`, `x-delivery-limit` 5, at most 256 or 128 MiB, `reject-publish` when full), three delay queues `index.<q>.retry.1..3` behind `xype.index.<q>.retry` (about 1, 2 and 4 minutes, then back to `index.<q>`), and `index.<q>.dlq` (24 hours, the life of the keys that could decrypt it; at most 64 MiB, the oldest dropped first). The broker blocks publishers below 512 MB of free disk.
- **Least privilege.** No service has configure rights. The backend may publish only to `xype.index.chunks` and read only `index.vectors`; the indexer may publish only to `xype.index.vectors` and read only `index.chunks`. Each may also publish to the retry and dead-letter exchanges of the queue it consumes. An integration test checks every refusal. Because a result can only come from the indexer's user, a compromised backend cannot forge vectors, and the vector consumer (8c) still accepts a result only for a leaf it has pending.
- **Messages.** Versioned JSON (`common_lib/index_messages.py`), not protobuf, which only the gRPC layer may import: `ChunkJob` on `index.chunks` (ids, the AAD inputs, the `ChunkRef` with its leaf id, nonce and ciphertext) and `EmbeddedChunk` / `RejectedChunk` on `index.vectors`. Every field is on a reviewed allow-list, every string has a pattern, and bodies over 128 KiB are refused before parsing.
- **Bus.** `MessageBus` (`common_lib/messaging/`, RabbitMQ in `RabbitBus`) publishes persistently with the W3C trace context and waits for the broker's confirm with `mandatory`, so an unroutable or full queue is an error. A message published with a TTL carries an absolute deadline (`x-xype-expires-at`): it is never handled after it, retries and dead letters keep only the time left, and the broker drops it on time (an expired dead letter leaves the DLQ at once, so expirations are counted from the `messaging.dead_lettered` log, not the DLQ). A retry going back to a full queue waits there (`at-least-once` dead-lettering) instead of vanishing. A handler returns nothing (acknowledged) or a fixed reason (copied to the `.dlq` with `x-xype-reason`, then acknowledged). On a retryable error the copy goes to the next delay queue with `x-xype-attempt`; after three retries it is dead-lettered as `redelivery_limit`. Only the bus's own headers and the trace context survive a copy; a forged attempt count is dead-lettered as malformed. RabbitMQ 4 does not count an explicit requeue towards `x-delivery-limit`, which stays as the net for consumers that crash mid-message. Delivery is at least once: handlers are idempotent.

### Implementation notes (slice 5b)

- **Request and response.** `POST /api/v1/auth/session-key` takes `{client_public_key}`, the raw 32-byte X25519 key in standard base64 with padding. It returns `{key_id, server_public_key, wrapped_key, expires_at}`. `wrapped_key` is base64 of `nonce(12) ‖ ciphertext ‖ tag(16)` (`seal_session_key`, checked against the shared vectors). Slice 7a adds `repository_ids` (at most 64) to the request and `repository_keys: [{repository_id, hmac_key_id, wrapped_key}]` to the response (ADR-0016).
- **Ids.** `key_id` is a UUIDv7 from the injected clock (`common_lib.domain.uuid7`; Python 3.12 has no `uuid.uuid7`).
- **Expiry.** `expires_at` is `created_at + 12 h` (`SESSION_KEY_MAX_AGE_SECONDS`), the last moment a stream accepts the key. The store keeps it for 24 h only so the indexer can finish queued jobs. `check_key_age` is the age check; the gateway calls it on `Hello` and on each payload from slice 6. It is not in `KeyStore.get`, because the indexer reads keys past 12 h.
- **Cap.** `put` takes `max_active` (`SESSION_KEYS_MAX_ACTIVE`, default 8). The user and family indexes are sorted sets scored by `created_at` in milliseconds. In the same script, ids of expired keys leave the user's index, and the oldest other keys over the cap are deleted with their binding, counters and index entries. The new key is never the one evicted, even if another replica's clock is behind.
- **Revocation tombstones.** After a revocation, the revoked token family's access tokens still verify for up to 15 minutes (ADR-0014). Without more, one could mint a new key into the revoked family. So `revoke_family` and `revoke_user` write a tombstone (`xype:skr:f:<id>`, `xype:skr:u:<id>`) for `REVOCATION_MEMORY_SECONDS` (17 min: the longest access token, twice the skew and a minute of headroom) in the same script that deletes the keys.
  - `put` refuses (`KeyRevokedError`, answered as 401 `invalid_token`) for a revoked family.
  - It also refuses for a revoked user, when the caller's access token was issued (`iat`) at or before the revocation. A login after a secret rotation mints again.
  - The user tombstone holds the revocation time plus the 30 s clock skew of ADR-0014, taken after the refresh tokens were revoked. That covers a login or refresh in flight, which signs its token after the revocation, and a gateway clock ahead of the admin's. A genuine new login in those 30 s gets 401 on `/session-key` and retries.
  - The revoke script deletes before it writes and may run on a full store (`allow-oom`), so a revocation never fails for lack of memory.
- **Order on revocation.** Refresh tokens (Postgres), then session keys, then the revocation message to the replicas. Each step is idempotent: when one fails with 503, running the admin command again completes the rest. On refresh-token reuse the message is published even when the key store is down; the next presentation of a revoked token deletes the keys.
- **Rate limit.** 10 mints per minute and user (`SESSION_KEYS_PER_MINUTE`), on top of the 200 requests per minute every authenticated route counts.
- **Deploy.**
  - `keystore` runs the `redis` image with the same entrypoint in `REDIS_MODE=keystore`: TLS only, its own leaf certificate, `noeviction`, 16 MB of data in a 40 MiB container, no persistence.
  - The `keys` network is internal and only `backend` joins it until the indexer does (slice 8).
  - The backend's ACL user is limited to `~xype:sk*`, with no channels and, of scripting, only `EVALSHA` and `SCRIPT LOAD`.
  - When the store is full, a write fails and the request answers 503. Keys are never evicted.
  - To fit the 4 GB budget, the cache's limit went from 128 to 96 MiB. It measured 9 MiB, with 64 MB of data allowed.

## Pros and cons of the options

### 2. The gateway decrypts in-process

- Good: no key in Redis, fewest places that hold a key.
- Bad: the gateway carries the embedding CPU load, and a 4-hour first index has no resumable queue.
- Bad: the backend must join the `models` network.

### 3. The key wrapped inside the same broker message

- Good: no Redis lookup in the worker.
- Bad: anyone who reads the broker and holds the KEK can read every queued chunk, so the broker becomes a single point of exposure. This breaks the "key next to ciphertext" rule in spirit.

## More information

- Amends ADR-0013 (nonce and AAD rules), ADR-0004 (the `xype.index` exchange and queues), ADR-0034 (the `keystore` service and `keys` network) and ADR-0006 (the indexer's key-store read).
- Related: ADR-0014 (revocation), ADR-0016 (repository keys), `docs/privacy.md` (limits and the model-inversion caveat).
- Chat persistence (`chat_messages.content_enc`, Phase 4) needs a long-lived key and is decided then, not here.
