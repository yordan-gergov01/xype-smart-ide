# 06 — Testing

## TDD in vertical slices
1. Agree on the seam and the public interface.
2. Write a failing test through the public interface.
3. Make it pass with the simplest code.
4. Refactor with tests green.

## What and how
- Do test behaviour through public interfaces, never private helpers or call order.
- Do prefer fakes (in-memory adapters) over mocks. Use mocks only at true external boundaries (HTTP to a third party).
- Do run one shared contract-test suite against both the real adapter and its fake.
- Do mark tests: unit (default, no I/O), `integration` (testcontainers: Postgres, Redis), `e2e`.
- Never let a test run a real `claude` or call a paid API or the internet; use the fake runner with recorded sessions. The network guards (`server/tests/support/network_guard.py`, and `tools/vitest-network-guard.mjs` in every vitest `setupFiles`) fail any connection from the test process except to this machine; the Node one also refuses to start the real `claude`.
- Never put real (non-sample) code, secrets or personal data in fixtures. Use seeded sample repos and recorded sessions of them.
- Coverage ≥ 85% on core modules; never lower a threshold to make CI pass.

## Bugs
- First build a reliable pass/fail reproduction (a failing test), then hypothesize (`diagnosing-bugs` skill).
- Every fixed bug gets a regression test in the same commit.

## Pyramid
Unit (fakes) → integration (testcontainers) → contract (adapters, the runner included) → e2e (a job through every stage with the fake runner) → measurement on real jobs, run by the owner (Phase 9).
