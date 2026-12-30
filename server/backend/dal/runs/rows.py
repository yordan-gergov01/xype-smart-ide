"""Rows to values and back for the run store's tables."""

from collections.abc import Mapping
from dataclasses import asdict
from datetime import timedelta

from backend.dal.runs.facts import box_of, busy_of, run_columns, tokens_of, tools_of
from common_lib.factory import (
    Actor,
    AgentName,
    AgentRun,
    BoxUse,
    ChecksOutcome,
    ChecksRun,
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
    Trouble,
    TroubleRecorded,
    Verdict,
)
from common_lib.models import AgentRun as AgentRunRow
from common_lib.models import Base, Job, JobEvent
from common_lib.models import BoxUse as BoxUseRow
from common_lib.models import ChecksRun as ChecksRunRow
from common_lib.models import ReviewVerdict as ReviewVerdictRow
from common_lib.models import StageTransition as StageTransitionRow
from common_lib.models import TroubleRecorded as TroubleRow
from common_lib.runs import JobCard

type Detail = StageTransitionRow | AgentRunRow | ReviewVerdictRow | ChecksRunRow | TroubleRow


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
    ledger: JobEvent, job: JobRef, detail: Detail | None, box: BoxUseRow | None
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
            return _agent_run(ledger, job, detail, box)
        case ChecksRunRow():
            return ChecksRun(
                event_id=event_id,
                job=job,
                at=at,
                stage=Stage(detail.stage),
                outcome=ChecksOutcome(detail.outcome),
                duration_ms=detail.duration_ms,
                box=box_of(box),
            )
        case TroubleRow():
            return TroubleRecorded(event_id, job, at, Stage(detail.stage), Trouble(detail.trouble))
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


def _agent_run(ledger: JobEvent, job: JobRef, row: AgentRunRow, box: BoxUseRow | None) -> AgentRun:
    return AgentRun(
        event_id=ledger.event_id,
        job=job,
        at=ledger.at,
        stage=Stage(row.stage),
        agent=AgentName(row.agent),
        model=row.model,
        outcome=RunOutcome(row.outcome),
        is_error=row.is_error,
        turns=row.turns,
        duration_ms=row.duration_ms,
        estimated_cost_usd=row.estimated_cost_usd,
        tools=tools_of(row),
        busy=busy_of(row),
        instructions=row.instructions,
        claude_version=row.claude_version,
        tokens=tokens_of(row),
        box=box_of(box),
    )


type Row = tuple[type[Base], Mapping[str, object]]


def detail_rows(position: int, event: FactoryEvent) -> list[Row]:
    """The event's rows in its own tables; none for an event that is only its ledger row."""
    match event:
        case StageTransition():
            return [(StageTransitionRow, _transition_columns(position, event))]
        case AgentRun():
            run = {
                "position": position,
                "stage": event.stage,
                "agent": event.agent,
                "model": event.model,
                "outcome": event.outcome,
                "is_error": event.is_error,
                "turns": event.turns,
                "duration_ms": event.duration_ms,
                "estimated_cost_usd": event.estimated_cost_usd,
                **run_columns(event),
            }
            return [(AgentRunRow, run), *_box_row(position, event.box)]
        case ChecksRun():
            checks = {
                "position": position,
                "stage": event.stage,
                "outcome": event.outcome,
                "duration_ms": event.duration_ms,
            }
            return [(ChecksRunRow, checks), *_box_row(position, event.box)]
        case TroubleRecorded():
            trouble = {"position": position, "stage": event.stage, "trouble": event.trouble}
            return [(TroubleRow, trouble)]
        case ReviewVerdict():
            verdict = {
                "position": position,
                "lens": event.lens,
                "review_round": event.review_round,
                "verdict": event.verdict,
            }
            return [(ReviewVerdictRow, verdict)]
        case JobCreated():
            return []


def _box_row(position: int, box: BoxUse | None) -> list[Row]:
    return [] if box is None else [(BoxUseRow, {"position": position, **asdict(box)})]


def _transition_columns(position: int, event: StageTransition) -> Mapping[str, object]:
    return {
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
