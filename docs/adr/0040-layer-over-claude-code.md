# 0040 — XYPE as a layer over Claude Code with a software factory

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §1, §2

## Context and problem statement

Phases 0–2 built an AI-native IDE that ran its own AI stack: a local completion model, local embeddings, client-side chunking, encrypted Merkle sync to a server, retrieval over pgvector, a gRPC session stream, RabbitMQ workers and, later, paid models. A measurement in Phase 3 showed the local path cannot serve interactive completion on the target machine: a 1.5B model on CPU gave a P50 of 2–20 s. Meanwhile Claude Code already does the open-ended coding work well with the developer's own account. The owner decided to drop the old concept and build XYPE as a layer over Claude Code with a software factory.

## Decision drivers

- Use the strongest available coding agent instead of building a weaker one.
- Keep code off XYPE's servers by not needing it there at all.
- Deterministic control over what agents may do, in which order, with evidence.
- Nothing kept "for later": unused code is deleted, not parked.

## Considered options

1. **XYPE as a layer over the user's own Claude Code, with a software factory.**
2. Keep the own AI stack and add Claude as a paid provider.
3. Keep the own AI stack only.

## Decision outcome

Chosen option: **1**, because it puts the coding work on Claude Code and focuses XYPE on what it adds: the factory, its checks, the dashboard and the IDE.

Removed with this decision (git history keeps it): the LLM worker, the indexer, local models (Ollama, FIM, embeddings), client chunking, Merkle sync, client encryption and scrubbing, the key store and its KEK, the gRPC stream and `proto/`, RabbitMQ, retrieval and pgvector, the paid-provider adapter, fine-tuning and the architecture advisor. ADRs 0002–0005, 0013, 0015–0020 and 0037–0039 were deleted; their numbers are never reused.

Kept: the hub's auth, health, TLS and compose stack; the repository tooling, rules and agents; the IDE fork plan (Phase 8).

### Consequences

- Good: no model to host, no code in the hub, much less code to maintain.
- Good: the factory's control flow is ordinary code that can be tested.
- Bad: XYPE depends on Claude Code's CLI and on Anthropic's terms for how it may be driven (ADR-0041).
- Bad: code goes to Anthropic through the user's own Claude Code, under the user's own terms; XYPE cannot change that.

### Confirmation

The brief, plan, traceability and rules describe only the new concept; `grep` finds no runtime code of the old one.

## Pros and cons of the options

### Layer over Claude Code

- Good: the strongest agent, the user's own account and limits.
- Bad: an external CLI as the core dependency.

### Own stack plus Claude as a provider

- Good: keeps the old investment.
- Bad: two AI stacks to run; paid usage through XYPE, which the account terms forbid for subscriptions.

### Own stack only

- Bad: the measured latency made interactive use impossible on the target machine.

## More information

ADR-0041 (runner and accounts), ADR-0042 (spine), ADR-0045 (hub).
