# The spine sends events (slice 5.2)

Decision: ADR-0053. Contract: `docs/interfaces.md`, "event API" and "events".

## Goal

A job run on a developer's machine appears in the hub, and runs the same without one.

## Acceptance criteria

1. Each job creation, transition, finished agent run and lens verdict reaches the hub once.
2. A hub that is down, slow, silent or refusing changes neither the job's result nor what its commands print; a command ends at most 3 seconds later.
3. Events made offline survive the end of the process and are sent, in order, by a later command.
4. One event the hub refuses does not hold back the others; it is kept, counted by `hub` and tried again there.
5. No issue text, spec, review, error message, path, file name or session id is sent or saved.
6. Without configuration nothing is written or sent; bad settings are named by `hub`, never by value.
7. The secret and the token reach no file, output, stage, check, git or `gh`.
8. The hub accepts the events the spine records for a whole job.

## Out of scope

The verifier's events (PR 58), per-project opt-out, sending without a command running, webhooks.
