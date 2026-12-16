# 0045 — Hub: metadata only, webhooks, run store

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §2.5, §2.8, §5.1

## Context and problem statement

The factory runs on developers' machines and keeps its state in each project's `.factory/jobs/`. A view across projects, an inbox for proposals from Jira, Slack and Sentry, and history need a shared service. That service must not become a place where code lives.

## Decision drivers

- No code, file names, specs, reviews or transcripts in the hub.
- The factory keeps working when the hub is down.
- Reuse the auth, health, TLS and compose stack already built.

## Considered options

1. **A metadata-only hub: REST plus server-sent events, Postgres, webhooks in, the dashboard served from it.**
2. No hub: everything from local files.
3. A hub that stores full job artifacts.

## Decision outcome

Chosen option: **1**.

- **Stores**: projects, jobs, stage transitions, verdicts, risk bands, times, estimated cost, links to issues and PRs, inbox proposals and their decisions. Nothing else.
- **Never stores**: code, file names, specs, reviews, transcripts, prompts or issue bodies. These stay in `.factory/jobs/` and in the PR.
- **API**: REST under `/api/v1` for events from the spine and queries from the dashboard; server-sent events for live updates. Auth as in ADR-0014.
- **Webhooks**: GitHub, then Jira, Slack and Sentry (Phase 6). GitHub webhooks feed only the hub's history and inbox; intake reads issues with `gh` from the spine. A payload becomes metadata or an inbox proposal, never stored whole.
- **No queue and no stream protocol**: the event rate of a handful of developers fits plain HTTP; a queue comes back only with an ADR if jobs ever run on servers.
- The models privacy test allow-lists every text column with the reason it is metadata.

### Consequences

- Good: small surface; a breach leaks job metadata, not code.
- Good: the existing auth, health and TLS work carries over.
- Bad: the dashboard cannot show a spec or a review; it links to the PR or opens the local file in the IDE.

### Confirmation

`server/tests/unit/common_lib/test_models_privacy.py` fails on any text, JSON or array column that is not on the reviewed allow-list and on any byte column; the event API's request models reject unknown fields.

## Pros and cons of the options

### Metadata-only hub

- Good: shared view without shared code.
- Bad: one more service to run.

### No hub

- Bad: no cross-project view, no webhooks, no history.

### Full artifacts

- Bad: the hub would hold code and specs.

## More information

ADR-0011 (metadata-only logs), ADR-0014 (auth), ADR-0046 (dashboard).
