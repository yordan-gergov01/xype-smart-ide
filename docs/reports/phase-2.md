# Phase 2 report: Indexing and context

- Date: 2026-11-28
- Scope: brief §9 Phase 2, `docs/plan.md` Phase 2, spec `.claude/specs/phase-2/spec.md`
- Merged as PRs #8–#35 on `master` (last: `e833357`)

## 1. What was built

| Slice | PRs | What |
|---|---|---|
| 1 | #8 | Phase 2 plan, ADR-0014 to ADR-0020 (Proposed), sequence diagrams for context awareness and Merkle sync, `docs/privacy.md` with the model-inversion caveat |
| 2 | #9 | The `clients/xype-ai` package and its boundaries; all 7 tree-sitter grammars built to WebAssembly from pinned sources (ADR-0017) |
| 3 | #10 | AES-256-GCM payload crypto with directional keys and counter nonces, keyed HMAC obfuscation, the key store, the server's secret scrubber and the shared rule file, cross-language test vectors |
| 4 | #11 | TLS on every hop that carries payloads (edge proxy, backend, gRPC, Postgres, Redis, the key store, RabbitMQ), with a name-constrained local dev CA (ADR-0036) |
| 5 | #12, #13 | Client credentials, short-lived access tokens, rotating refresh tokens with reuse detection, per-user rate limits; session keys by X25519 in a separate non-evicting key store |
| 6 | #14, #15 | The gRPC `Session` stream: authentication on open, repository authorisation per message, heartbeats, token-expiry notice, revocation closes live streams, drain on shutdown |
| 7 | #17–#19 | Repository HMAC keys delivered with session keys; `VectorStore` on pgvector HNSW; the Merkle index with compare-and-set apply |
| 8 | #20–#27 | Merkle sync over the stream; the index message bus and quorum queues with dead-letter queues; the indexer worker (decrypt, re-check in killable child processes, embed, wipe); pending leaves, uploads, result settling and re-requests |
| 9–11 | #29–#33 | The client: path exclusion and scrubbing, encryption and obfuscation, AST chunking and the call graph, the workspace walker, the session client, and the sync engine running in a worker thread of the extension with idle-time scheduling and a CPU cap |
| 12a | #35 | End to end on a seeded sample repository with the privacy scan, on a throwaway stack (`docs/runbooks/e2e.md`). Two fixes the run found: an interrupted server scan is retried, and the scrub budget is CPU time |

Also merged during the phase:
- #16: XYPE described as a standalone product.
- #28: ADR-0037, weight-space programming (Proposed, deviation).
- #34: ADR-0039, the architecture advisor (Proposed, deviation).

## 2. How to run it

- Unit and integration tests: section 2 of the Phase 1 report, plus `npm test -w clients/xype-ai`. The integration and end-to-end runs need Docker.
- The stack: `docs/runbooks/local-dev.md`.
- The end-to-end run: `docs/runbooks/e2e.md`. It runs a separate compose project, `xype-e2e`, with generated values, then `pytest -m e2e`.

## 3. Acceptance (spec, phase exit)

| # | Criterion | Result | Proof |
|---|---|---|---|
| 1 | The sample repository is indexed end to end from the extension through the stream, the broker and the indexer into pgvector, and a changed file syncs as a delta only | Met | `server/tests/e2e/test_sample_repo.py` (#35): the extension's real `syncWorker.cjs` against the full stack. All chunks are indexed and none is pending; a one-line edit changes exactly one `code_chunks` row and no leaf count. Last 5 runs in a row green (see section 6) |
| 2 | Privacy suite green: no plaintext in Postgres, Redis, RabbitMQ, logs or traces | Met | The same test scans everything listed after this table. A positive control proves each kind of place is read. Per-path tests: `test_privacy.py`, `test_handler.py`, `test_chunk_uploads.py`, `test_probes.py` |
| 3 | An expired or revoked token cannot open the stream, and refresh rotates | Met | `test_grpc_stream.py` (`test_refuses_a_stream_without_a_valid_token`, `test_token_expiry_sends_the_notice_then_closes`), `test_stream_revocation.py`, `test_auth_service.py` (`test_refresh_rotates_and_reuse_revokes_the_family`, `test_refresh_refuses_unknown_expired_and_disabled`) |
| 4 | Request 201 within a minute is refused with a fixed error | Met | `test_auth_service.py::test_request_201_within_a_minute_is_refused`, `test_auth_api.py::test_rate_limit_answers_429_with_retry_after`; on the stream: `test_grpc_stream.py::test_messages_past_the_rate_limit_are_refused_with_retry_after` |
| 5 | All connections that carry payloads use TLS with the dev CA | Met | `test_compose.py` (`test_stores_have_no_plaintext_listener`, `test_the_session_stream_goes_through_the_edge_over_verified_tls`), `test_probes.py` (each store refuses plaintext), `test_tls.py`; the end-to-end client trusts only the dev CA |
| 6 | Lint, types, tests (coverage ≥ 85% on core modules), size, duplication and import checks green; compose healthy within the memory budget | Met, except two core modules under 85% | Section 4 |

The privacy scan in criterion 2 covers these places:
- a Postgres dump and the data directory, the write-ahead log included;
- both Redis stores: every database, plus their files on disk;
- the RabbitMQ data directory, with every queue (dead-letter queues included) empty;
- the backend's and the indexer's temporary files;
- every service's log, at DEBUG;
- every span (the collector at detailed verbosity).

It searches for the repository's canary words (as is, lowercased, hex, base64), a planted secret, and the unkeyed SHA-256 of every path, file and line range.

## 4. Results

| Check | Result |
|---|---|
| Server unit tests | 777 passed, 1 skipped. Coverage 86.89% overall (threshold 85%). The Postgres, Redis and RabbitMQ adapters (`backend/dal/`, `common_lib/keystore/redis_store.py`, `common_lib/messaging/rabbit.py`) are covered by the integration tests, which the unit coverage does not count. `indexer/main.py` is the composition root, run by the end-to-end test. Core modules together: 97% (`backend/services/`, `backend/grpc/`, `common_lib/security/`, `common_lib/merkle.py`, `indexer/handler.py`, `scan.py`, `scan_worker.py`). Two are below 85%: `indexer/scan_worker.py` at 76%, whose `main` runs only in the child processes that `test_scan.py` starts (coverage does not trace them), and `backend/grpc/upload.py` at 83%, a gap to close |
| Server integration tests | 101 collected (testcontainers: Postgres + pgvector, Redis, the key store, RabbitMQ); CI runs all but the `models` tests, and the `integration` job is green on #35 |
| Client tests (vitest) | 220 passed, 1 skipped, in 20 files; the Extension Development Host smoke test (`npm run smoke`) runs locally only |
| End-to-end | `pytest -m e2e`: the last 5 runs in a row green after the fixes, about 3 min each on the same stack (slower as data accumulates; `down -v` resets). Before the fixes 3 of 16 runs failed, so five green runs do not prove the cause is gone (section 6) |
| Types, lint, boundaries | mypy strict (235 files), ruff, ESLint, tsc, Prettier; 16 import contracts kept |
| Size and duplication | No source file over 500 lines, no function over 50 lines; jscpd: 1 small clone (14 lines), under the threshold |
| CI on `master` | All jobs green: repo-checks, python, integration, node, dependency-scan, sbom, secret-scan |
| Memory | Limits of the long-running services 3688 MiB, Ollama 2304 MiB of it. Measured during indexing ≈ 1.8 GiB, Ollama ≈ 1.2 GiB of it with the embedding model loaded. The stack fits Docker's 3.7 GiB on this machine |
| Paid API calls | None. Only the mock provider and the local Ollama models were used |

## 5. Traceability delta

Out of 60 rows (`docs/traceability.md`, checked with the `traceability-check` skill on 2026-11-28; no broken links, every implemented row has tests):

| Status | Phase 1 | Phase 2 |
|---|---|---|
| Implemented | 2 (T21, T31) | 5: T12 (Merkle delta sync), T15 (idle-time hashing), T19 (stateless embedding), plus T21 and T31 |
| In progress | 6 | 17 |
| Deviation | 1 (T36) | 1 (T36) |
| Planned | 51 | 37 |

Rows updated in this check: T1, T10, T12, T13, T14, T15, T19, T20, T23, T24, T48, T51. They had stale "planned (2)" statuses or slice notes.

ADRs:
- Accepted: 0001, 0004, 0005, 0006, 0007, 0008.
- Proposed, waiting for the owner: 0002, 0003, 0009–0020, 0034–0036, 0038.
- Proposed deviations: 0037, 0039.

## 6. Open risks and follow-ups

| Item | Where |
|---|---|
| A clean chunk was rejected as `unscannable` in 3 of 16 end-to-end runs. Fixed by retrying an interrupted scan (#35), but the root cause was not reproduced in isolation; the indexer now logs a fixed cause | ADR-0019 |
| The end-to-end test and the smoke test run locally only. The owner chose a scheduled and on-demand CI job (2026-11-29); built after this report (`.github/workflows/e2e.yml`) | `docs/runbooks/e2e.md` |
| Sign-out only deletes the stored credentials; a server route that revokes the token family is missing | Spec, slice 11 notes |
| The client tree keeps every chunk's scrubbed content in memory (strings cannot be wiped); a large repository may need re-reading instead | Spec, slice 11 notes |
| 11b2: the client does not announce its chunker and grammar version, so two clients that cut differently are not detected. The owner chose to refuse the sync on a mismatch (2026-11-29); built after this report (slice 11b2) | ADR-0017 |
| The client's scrubber measures wall time (the server now measures CPU time); a timed-out file waits for the next walk | ADR-0019 |
| `backend/grpc/upload.py` is at 83% unit coverage, under the 85% bar for core modules | Next slice that touches uploads |
| The network guard covers the test process only, not containers, subprocesses or native sockets | ADR-0012 |
| Encryption at rest and Docker secrets, before hosting | `docs/plan.md` §3a |
| R1 (completion P99 < 200 ms on CPU) and R12 (8 GB machine with completion load) | Phase 3 |

## 7. Questions for the owner

1. Approve the Proposed ADRs, and the deviations ADR-0037 and ADR-0039. Once ADR-0039 is approved, rule 03 and `CLAUDE.md` gain the decision knowledge base and the web research tool.
2. Confirm that slice 11 was split into 11a, 11b and 11c (done and merged).
3. 11b2: when a client's chunker version differs from the index, should the server refuse the sync, or keep one index per version?
4. Should CI run the end-to-end test and the smoke test? Either needs Docker, about 1.6 GB of models, and a few minutes per run.
5. The volume `xype_ollama_data` was deleted by mistake during the slice 12a clean-up (#35's override did not mark it external; fixed in this commit). Re-download the two models (≈ 1.6 GB): `docker compose -f deploy/docker-compose.yml --env-file deploy/env/.env up -d ollama-pull` recreates the volume and downloads `OLLAMA_PULL_MODELS`. Or should I do it?
6. Old volumes: `xype-s5_*` and `xype-s5b_*` from earlier temporary projects can be removed.

## 8. The owner's answers (2026-11-29)

1. Every Proposed ADR is accepted, the deviations ADR-0037 and ADR-0039 included. ADR-0037's gates still apply per session. Rule 03 and `CLAUDE.md` now name the decision knowledge base and the web research tool.
2. The 11a/11b/11c cut is confirmed.
3. On a chunker version mismatch the server refuses the sync; one index per repository.
4. The end-to-end and smoke tests run in CI on a schedule and on demand, not on every pull request.
5. Claude Code re-downloaded the models on 2026-11-29 into `xype_ollama_data` (`qwen2.5-coder:1.5b`, `qwen3-embedding:0.6b`).
6. The volumes `xype-s5_*` and `xype-s5b_*` were removed.
