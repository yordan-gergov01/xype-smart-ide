"""Rows to values and back for the run store's tables."""

from collections.abc import Mapping
from datetime import timedelta

from common_lib.factory import (
    Actor,
    AgentName,
    AgentRun,
    FactoryEvent,
    JobCreated,
    JobRef,
    JobState,
    Lens,
    ReviewVerdict,
    RiskBand,
    RunOutcome,
    Stage,
    StageTransition,
    Status,
    TransitionName,
    Verdict,
)
from common_lib.models import AgentRun as AgentRunRow
from common_lib.models import Base, Job, JobEvent
from common_lib.models import ReviewVerdict as ReviewVerdictRow
from common_lib.models import StageTransition as StageTransitionRow
from common_lib.runs import JobCard


def _band(value: str | None) -> RiskBand | None:
    return None if value is None else RiskBand(value)


def state_of(job: Job) -> JobState:
    return JobState(
        seq=job.seq,
        stage=Stage(job.stage),
        status=Status(job.status),
        review_round=job.review_round,
        rule_band=_band(job.rule_band),
        risk_band=_band(job.risk_band),
        pr=job.pr,
        estimated_cost_usd=job.estimated_cost_usd,
        updated_at=job.updated_at,
        finished_at=job.finished_at,
    )


def card_of(job: Job, repository: str) -> JobCard:
    return JobCard(job.id, repository, job.issue, job.created_at, state_of(job))


def event_of(
    ledger: JobEvent,
    job: JobRef,
    detail: StageTransitionRow | AgentRunRow | ReviewVerdictRow | None,
) -> FactoryEvent:
    """The event as it was sent (a `since` after `at` comes back as `at`)."""
    event_id, at = ledger.event_id, ledger.at
    match detail:
        case StageTransitionRow():
            return StageTransition(
                event_id=event_id,
                job=job,
                at=at,
                seq=ledger.seq or 0,
                name=TransitionName(detail.name),
                actor=Actor(detail.actor),
                from_stage=Stage(detail.from_stage),
                from_status=Status(detail.from_status),
                since=at - timedelta(milliseconds=detail.duration_ms),
                to_stage=Stage(detail.to_stage),
                to_status=Status(detail.to_status),
                review_round=detail.review_round,
                band=_band(detail.band),
                pr=detail.pr,
            )
        case AgentRunRow():
            return AgentRun(
                event_id=event_id,
                job=job,
                at=at,
                stage=Stage(detail.stage),
                agent=AgentName(detail.agent),
                model=detail.model,
                outcome=RunOutcome(detail.outcome),
                is_error=detail.is_error,
                turns=detail.turns,
                duration_ms=detail.duration_ms,
                estimated_cost_usd=detail.estimated_cost_usd,
            )
        case ReviewVerdictRow():
            return ReviewVerdict(
                event_id=event_id,
                job=job,
                at=at,
                lens=Lens(detail.lens),
                review_round=detail.review_round,
                verdict=Verdict(detail.verdict),
            )
        case None:
            return JobCreated(event_id, job, at)


def detail_row(
    position: int, event: FactoryEvent
) -> tuple[type[Base], Mapping[str, object]] | None:
    """The event's own table and row; None for an event that is only its ledger row."""
    match event:
        case StageTransition():
            return StageTransitionRow, {
                "position": position,
                "name": event.name,
                "actor": event.actor,
                "from_stage": event.from_stage,
                "from_status": event.from_status,
                "to_stage": event.to_stage,
                "to_status": event.to_status,
                "duration_ms": event.duration_ms,
                "review_round": event.review_round,
                "band": event.band,
                "pr": event.pr,
            }
        case AgentRun():
            return AgentRunRow, {
                "position": position,
                "stage": event.stage,
                "agent": event.agent,
                "model": event.model,
                "outcome": event.outcome,
                "is_error": event.is_error,
                "turns": event.turns,
                "duration_ms": event.duration_ms,
                "estimated_cost_usd": event.estimated_cost_usd,
            }
        case ReviewVerdict():
            return ReviewVerdictRow, {
                "position": position,
                "lens": event.lens,
                "review_round": event.review_round,
                "verdict": event.verdict,
            }
        case JobCreated():
            return None
