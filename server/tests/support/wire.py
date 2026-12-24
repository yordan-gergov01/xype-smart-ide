"""Factory events as a spine sends them: the JSON of docs/interfaces.md, written by hand
here so that a change of the API's models shows up as a failing test."""

from collections.abc import Sequence
from datetime import datetime

from common_lib.factory import (
    AgentRun,
    FactoryEvent,
    JobCreated,
    ReviewVerdict,
    StageTransition,
    event_type,
)


def _time(value: datetime) -> str:
    """As JavaScript's `toISOString`."""
    return value.strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"


def wire(event: FactoryEvent) -> dict[str, object]:
    common: dict[str, object] = {
        "type": str(event_type(event)),
        "event_id": str(event.event_id),
        "job": {
            "repository": event.job.repository,
            "issue": event.job.issue,
            "created_at": _time(event.job.created_at),
        },
        "at": _time(event.at),
    }
    match event:
        case JobCreated():
            return common
        case StageTransition():
            optional = {"band": event.band, "pr": event.pr}
            return {
                **common,
                "seq": event.seq,
                "name": event.name,
                "actor": event.actor,
                "left": {
                    "stage": event.from_stage,
                    "status": event.from_status,
                    "since": _time(event.since),
                },
                "entered": {"stage": event.to_stage, "status": event.to_status},
                "review_round": event.review_round,
                **{key: value for key, value in optional.items() if value is not None},
            }
        case AgentRun():
            return {
                **common,
                "stage": event.stage,
                "agent": event.agent,
                "model": event.model,
                "outcome": event.outcome,
                "is_error": event.is_error,
                "turns": event.turns,
                "duration_ms": event.duration_ms,
                "estimated_cost_usd": float(event.estimated_cost_usd),
            }
        case ReviewVerdict():
            return {
                **common,
                "lens": event.lens,
                "review_round": event.review_round,
                "verdict": event.verdict,
            }


def batch(events: Sequence[FactoryEvent]) -> dict[str, object]:
    return {"events": [wire(event) for event in events]}


def server_sent(text: str) -> list[dict[str, str]]:
    """The messages of an event stream, one dictionary of fields each; comments left out."""
    blocks = [block.splitlines() for block in text.split("\n\n")]
    fields = [
        dict(line.split(": ", 1) for line in block if line and not line.startswith(":"))
        for block in blocks
    ]
    return [message for message in fields if message]
