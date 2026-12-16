# 08 — Observability

## Logs
- Do log structured JSON via `structlog`; event names are `area.action` (`job.stage.started`, `auth.refresh.reused`).
- Do log **metadata only**: ids (request, correlation, trace, user, job), stages, sizes, latencies, model, turns, estimated cost, outcome.
- Never log request or response bodies, code, prompts, specs, reviews, transcripts, issue bodies, file names, headers with credentials, or exception messages that may contain payloads. The body-stripping middleware and its test enforce this.

## Traces
- Do propagate W3C `traceparent` and `x-correlation-id` across REST calls; the spine records the trace and correlation ids per job and stage (the `claude` process cannot carry them).
- Never put payload content in span attributes; use sizes and ids.

## Metrics (Prometheus)
- Do expose RED metrics for every service (rate, errors, duration).
- Factory metrics: jobs per stage and outcome, stage duration, review rounds, risk bands, estimated cost per model.
- Do keep label sets fixed and low-cardinality (`stage`, `model`, `band`, `outcome`). Never use user, project, job or file ids as labels; per-job cost lives in the hub's run store.
- Metric names: `xype_<area>_<name>_<unit>` (`xype_factory_stage_duration_seconds`).

## Health
- Every service exposes `/healthz` (liveness) and `/readyz` (dependencies ready); containers have healthchecks.
