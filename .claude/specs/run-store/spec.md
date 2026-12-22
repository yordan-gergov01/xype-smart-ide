# Run store and event API (slice 5.1)

Status: built. Decision: ADR-0047. Contract: `docs/interfaces.md`, "event API".

## Goal

One job's metadata, posted by a spine, is visible in the hub's reads and live stream.

## Acceptance criteria

1. Projects, jobs, transitions, agent runs, verdicts and bands are stored with times and estimated cost; every text column is on the privacy allow-list and CHECKed.
2. `POST /api/v1/events` refuses unknown fields and words, oversized bodies and batches, and events from the future, without echoing or logging them.
3. Repeated, late and out-of-order events give the same job as events in order.
4. Board, jobs, history, spending and cycle time are paged or bounded, and never cross teams.
5. The stream resumes from any position without a gap or a repeat, and ends with the access token.
6. Factory metrics use fixed labels only.
7. A user cannot change a job a teammate reported, nor keep its events from being stored.

## Properties

- P1. For every permutation and repetition of a job's events, the final state, cost and history are equal.
- P2. For every interleaving of writers in a team, a reader that asks for `position > last` sees each event once.

## Out of scope

The spine's sender (5.2), the React app (5.3), project filters, deletion and retention, webhooks and the inbox (6), verdicts of the verifier (7).
