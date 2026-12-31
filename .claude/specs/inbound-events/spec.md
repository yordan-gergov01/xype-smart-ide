# Inbound events

Slice 3.1 of the [roadmap](../roadmap/slices.md): 3.7 (13) and 3.11 (2 to 4). Decision: [ADR-0065](../../../docs/adr/0065-inbound-events.md). Code: `packages/factory-spine/src/inbound.ts`, `issues.ts`.

| Point | How |
|---|---|
| Jira and GitHub Issues are not hard-coded in the spine (3.7-13) | the intake knows `InboundSource`; GitHub is an adapter built in `cli-wiring.ts`. One place still knows GitHub, the number of a job, until 3.2 |
| The abstraction for events is there early (3.11-2) | `InboundEvent`, `InboundReport`, `InboundSource` |
| One contract for all sources (3.11-3) | one suite of tests, run for each adapter |
| No integration tied to an agent (3.11-4) | import rules in both directions |

## Acceptance criteria

1. The same tests pass for GitHub and for a source with refs like `ABC-12`.
2. An event holds a source and a ref only. A ref that is not letters, digits, `-` and `_`, or names another source, is refused.
3. The same thing told twice in one look is taken once.
4. A source that is not GitHub makes no job yet, even with the number of an issue.
5. For GitHub nothing changes: which issues enter, `issue.md`, the lines of `watch`. Two refusals read differently: "longer than the factory takes" and "has no usable https link".
6. An import of an adapter outside `cli-wiring.ts`, or of the rest of the spine in an adapter, fails the lint.

## Not in this slice

Jira, Slack or Sentry; webhooks; priorities, mapping and duplicates between sources; triage.
