# 0047 — Event API and run store: a ledger of strict events, polled for live updates

- Status: Accepted (the owner, 2026-12-24)
- Date: 2026-12-22
- Deciders: project owner
- Brief reference: §1.4, §2.5, §2.6, §5.1

## Context and problem statement

ADR-0045 makes the hub a metadata-only run store that spines post events to and the dashboard reads. Events come from developers' machines: late after being offline, repeated after a lost answer, and in any order. This ADR fixes how a job is identified, how events become state, and how a browser follows a job live.

## Decision drivers

- Nothing but reviewed metadata can enter, whatever a client sends.
- A repeated, late or out-of-order event never corrupts a job.
- No new infrastructure (ADR-0045: no queue, no stream protocol); the backend's Redis user has no pub/sub (ADR-0014).
- Revocation stays bounded by the access token's lifetime (ADR-0014).

## Considered options

1. **An event ledger in Postgres with a commit-ordered position, state folded from the events, and server-sent events that poll the ledger.**
2. The spine sends whole job snapshots; the last one wins.
3. The same ledger, with `LISTEN/NOTIFY` or Redis pub/sub to push updates.

## Decision outcome

Chosen option: **1**.

- **Tables**: `projects`, `jobs`, `job_events` (the ledger), and one row per event in `stage_transitions`, `agent_runs` or `verdicts`. Every text column is CHECKed in the database against a vocabulary or a narrow pattern.
- **Job identity**: team, repository, reporting user, issue number and the job's creation time. `issue-<n>` alone is local to one machine. Team and user come from the token, so nobody can write to a teammate's job; the whole team can read it.
- **Order**: `seq`, the place in the job's history, orders transitions; times do not. The transition with the highest `seq` decides the stage and status; bands take the maximum; cost adds up. The hub never re-runs the spine's state machine.
- **Idempotency**: an event id is unique within its job, and a place in a job's history is taken once. Not within the team: a teammate could otherwise use up the ids of someone else's events. The first event wins; the rest are counted as `ignored`.
- **Ledger position**: an identity column. A write locks its team's row first, so within a team positions become visible in order and a reader that remembers the last one misses nothing.
- **Live updates**: `GET /api/v1/stream` asks the ledger once a second per open stream, at most 10 streams per user and process. The token goes in the `Authorization` header only, never in the URL, so a browser needs a `fetch`-based reader instead of `EventSource`. The stream ends when the token expires; the client returns with a new token and `Last-Event-ID`.
- **Limits**: 100 events per batch, all or nothing; 128 KiB per body; 1000 events per user and minute (`EVENT_LIMIT_PER_MINUTE`) besides the request limit; two reports at a time per process, because they share the database connections with logins; spending names the 20 costliest models.
- **Links** are derived from the repository and the number, never stored as URLs.

### Consequences

- Good: a spine can replay a whole job after any failure, and the result is the same.
- Good: every replica can serve any stream; no broker to run.
- Bad: updates arrive up to a second late, and each open stream costs one small query a second.
- Bad: repository names are stored in clear; a name can say something about a project (`docs/privacy.md`).
- Bad: the hub believes a spine. A user can post false events about jobs of their own, and give them the same repository and issue as a teammate's, so the hub is never evidence for a merge (ADR-0044).
- Bad: a restart waits up to 10 s for open streams (uvicorn's graceful shutdown).

### Confirmation

One contract suite for the fake and the Postgres adapters (`server/tests/support/contracts/runs.py`), a concurrent-writers test, the models privacy test, and `server/tests/integration/test_hub_e2e.py`: one job posted shuffled and twice, followed live over a real socket. `server/tests/unit/common_lib/test_factory.py` compares the vocabularies with the TypeScript ones.

## Pros and cons of the options

### Snapshots

- Good: one table, trivially idempotent.
- Bad: no history, so no cycle time; an old snapshot can overwrite a newer one.

### Push from Postgres or Redis

- Good: no delay and no idle queries.
- Bad: a dedicated connection per process or a wider Redis ACL, and a fallback to the ledger is needed anyway for missed messages. Worth it only with far more viewers.

## More information

The contract: `docs/interfaces.md`, "event API". ADR-0045 (hub), ADR-0046 (dashboard), ADR-0011 (metrics).
