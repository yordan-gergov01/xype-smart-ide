"""Factory metrics in Prometheus (`FactoryMetrics`, rule 08, ADR-0011).

Every label comes from a fixed vocabulary. A model's name comes from a client, so it is
reduced to its family. Never a user, project or job id.
"""

from prometheus_client import CollectorRegistry, Counter, Gauge, Histogram

from common_lib.factory import AgentRun, FactoryEvent, StageTransition, Status, TransitionName

MODEL_FAMILIES = ("fable", "opus", "sonnet", "haiku")
_MINUTE, _HOUR, _DAY = 60, 3600, 86_400
# From a gate of seconds to a person who answers next week.
STAGE_BUCKETS = (
    *(5, 15, 30),
    *(_MINUTE, 5 * _MINUTE, 15 * _MINUTE, 30 * _MINUTE),
    *(_HOUR, 4 * _HOUR, _DAY, 3 * _DAY, 7 * _DAY),
)


def model_family(model: str) -> str:
    return next((family for family in MODEL_FAMILIES if family in model), "other")


class PrometheusFactoryMetrics:
    def __init__(self, registry: CollectorRegistry) -> None:
        self._events = Counter(
            "xype_factory_events_total",
            "Events received from spines; repeated ones are ignored.",
            ["outcome"],
            registry=registry,
        )
        self._transitions = Counter(
            "xype_factory_transitions_total",
            "Times a job left a stage's state, by that stage and the status it got.",
            ["stage", "outcome"],
            registry=registry,
        )
        self._stage_duration = Histogram(
            "xype_factory_stage_duration_seconds",
            "Time a job spent in a state, by stage and status (active, or waiting for a person).",
            ["stage", "status"],
            buckets=STAGE_BUCKETS,
            registry=registry,
        )
        self._review_rounds = Histogram(
            "xype_factory_review_rounds",
            "Review rounds a job had when its review ended.",
            buckets=(1, 2, 3),
            registry=registry,
        )
        self._bands = Counter(
            "xype_factory_risk_bands_total",
            "Risk assessments by final band.",
            ["band"],
            registry=registry,
        )
        self._runs = Counter(
            "xype_factory_agent_runs_total",
            "Agent runs by model family and outcome.",
            ["model", "outcome"],
            registry=registry,
        )
        self._cost = Counter(
            "xype_factory_estimated_cost_usd_total",
            "Estimated cost of agent runs by model family; an estimate, not a bill.",
            ["model"],
            registry=registry,
        )
        self._streams = Gauge(
            "xype_factory_open_streams", "Live streams this process serves.", registry=registry
        )

    def accepted(self, event: FactoryEvent) -> None:
        self._events.labels("accepted").inc()
        match event:
            case StageTransition():
                self._transition(event)
            case AgentRun():
                family = model_family(event.model)
                self._runs.labels(family, event.outcome).inc()
                self._cost.labels(family).inc(float(event.estimated_cost_usd))
            case _:
                pass

    def _transition(self, event: StageTransition) -> None:
        self._transitions.labels(event.from_stage, event.to_status).inc()
        self._stage_duration.labels(event.from_stage, event.from_status).observe(
            event.duration_ms / 1000
        )
        # The review ends when it passes or gives up; a round of changes goes on.
        gave_up = (
            event.name is TransitionName.REVIEW_CHANGES and event.to_status is Status.NEEDS_HUMAN
        )
        if event.name is TransitionName.REVIEW_PASSED or gave_up:
            self._review_rounds.observe(event.review_round)
        if event.name is TransitionName.RISK_ASSESSED and event.band is not None:
            self._bands.labels(event.band).inc()

    def ignored(self, count: int) -> None:
        self._events.labels("ignored").inc(count)

    def streams(self, open_streams: int) -> None:
        self._streams.set(open_streams)
