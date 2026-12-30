"""Factory events as a spine sends them: the JSON of docs/interfaces.md, written by hand
here so that a change of the API's models shows up as a failing test."""

from collections.abc import Mapping, Sequence
from dataclasses import asdict
from datetime import datetime

from common_lib.factory import (
    AgentRun,
    AnswerChecked,
    BoxUse,
    ChecksRun,
    FactoryEvent,
    FindingsSettled,
    JobCreated,
    ReviewVerdict,
    StageTransition,
    TroubleRecorded,
    event_type,
)


def _time(value: datetime) -> str:
    """As JavaScript's `toISOString`."""
    return value.strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"


def _known(fields: Mapping[str, object]) -> dict[str, object]:
    return {name: value for name, value in fields.items() if value is not None}


def _box(box: BoxUse | None) -> dict[str, object] | None:
    return None if box is None else _known(asdict(box))


def _run(event: AgentRun) -> dict[str, object]:
    optional = {
        "tools": event.tools and asdict(event.tools),
        "busy": event.busy and asdict(event.busy),
        "instructions": event.instructions,
        "claude_version": event.claude_version,
        "tokens": event.tokens and asdict(event.tokens),
        "box": _box(event.box),
    }
    return {
        "stage": event.stage,
        "agent": event.agent,
        "model": event.model,
        "outcome": event.outcome,
        "is_error": event.is_error,
        "turns": event.turns,
        "duration_ms": event.duration_ms,
        "estimated_cost_usd": float(event.estimated_cost_usd),
        **_known(optional),
    }


def _judgement(event: ReviewVerdict | FindingsSettled | AnswerChecked) -> dict[str, object]:
    match event:
        case ReviewVerdict():
            return {
                "lens": event.lens,
                "review_round": event.review_round,
                "verdict": event.verdict,
            }
        case FindingsSettled():
            return {
                "lens": event.lens,
                "review_round": event.review_round,
                "blockers": event.blockers,
                "majors": event.majors,
                "minors": event.minors,
                "refuted": event.refuted,
            }
        case AnswerChecked():
            return {"stage": event.stage, "agent": event.agent, "accepted": event.accepted}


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
            return {**common, **_run(event)}
        case ChecksRun():
            return {
                **common,
                "stage": event.stage,
                "outcome": event.outcome,
                "duration_ms": event.duration_ms,
                **_known({"box": _box(event.box)}),
            }
        case TroubleRecorded():
            return {**common, "stage": event.stage, "trouble": event.trouble}
        case ReviewVerdict() | FindingsSettled() | AnswerChecked():
            return {**common, **_judgement(event)}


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
