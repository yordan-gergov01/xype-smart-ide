# Evaluation data

Slice 2.2 of the [roadmap](../roadmap/slices.md): 3.4e and 3.4s (1 to 8). Decision: [ADR-0064](../../../docs/adr/0064-evaluation-data.md). The views come in 2.3 and 2.4.

| Point | Where it comes from |
|---|---|
| Jobs started, completed, failed, cancelled | transitions, there before |
| Time per stage and in all, retries | transitions, there before |
| Turns, cost | agent runs, there before; runs without a result since 2.2 |
| Tool calls | `tools` of an agent run |
| Model consumption | `tokens` of an agent run |
| Resource consumption | `box`: memory, processor, install time |
| Stage bottlenecks, queue and execution health | time in each state: active is work, waiting is a person |
| Failed integrations | `trouble.recorded`: `git`, `code-host`, `browser` |
| Docker failures | `trouble.recorded`: `docker` |
| Lock recovery | `trouble.recorded`: `lock` |
| Dependency installation failures | `box.installed` is false |
| Resource limits | `limit.reached`, the outcome of a run, `box.out_of_memory` |
| Provider availability | `busy` of an agent run; `trouble.recorded`: `claude` |

## Acceptance criteria

1. Each number above has a test that sees it change.
2. No text of an issue, a spec, a session, a path or an error is in `runs.jsonl` or in an event; the hub refuses every field and word it does not know.
3. What was not counted is absent or null, never 0.
4. A job runs the same when the kernel, Claude Code or the hub does not tell a number.

## Not in this slice

Any view; numbers from inside the project's tests (coverage, mutation); troubles without a job.
