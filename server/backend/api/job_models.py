"""Response bodies of the run store's reads. Links are derived here, never stored."""

import uuid
from collections.abc import Sequence
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

from common_lib.factory import (
    Actor,
    AgentName,
    AgentRun,
    AnswerChecked,
    BoxUse,
    BusyCalls,
    ChecksOutcome,
    ChecksRun,
    EventType,
    FindingsSettled,
    IssueRef,
    JobCreated,
    Lens,
    ReviewVerdict,
    RiskBand,
    RunOutcome,
    Stage,
    StageTransition,
    Status,
    Tokens,
    ToolCalls,
    TransitionName,
    Trouble,
    TroubleRecorded,
    Verdict,
)
from common_lib.runs import (
    Board,
    CycleTime,
    FeedEntry,
    HistoryEntry,
    JobCard,
    Spend,
    Spending,
    Spread,
    Window,
)

GITHUB = "https://github.com"


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class JobBody(_Body):
    id: uuid.UUID
    repository: str
    issue: IssueRef
    # The hub never knows where a Jira ticket is.
    issue_url: str | None
    pr: int | None
    pr_url: str | None
    stage: Stage
    status: Status
    review_round: int
    rule_band: RiskBand | None
    risk_band: RiskBand | None
    estimated_cost_usd: float
    created_at: datetime
    updated_at: datetime
    finished_at: datetime | None

    @classmethod
    def of(cls, card: JobCard) -> "JobBody":
        state, base = card.state, f"{GITHUB}/{card.repository}"
        return cls(
            id=card.id,
            repository=card.repository,
            issue=card.issue,
            issue_url=f"{base}/issues/{card.issue}" if isinstance(card.issue, int) else None,
            pr=state.pr,
            pr_url=None if state.pr is None else f"{base}/pull/{state.pr}",
            stage=state.stage,
            status=state.status,
            review_round=state.review_round,
            rule_band=state.rule_band,
            risk_band=state.risk_band,
            estimated_cost_usd=float(state.estimated_cost_usd),
            created_at=card.created_at,
            updated_at=state.updated_at,
            finished_at=state.finished_at,
        )


class ColumnBody(_Body):
    stage: Stage
    total: int
    jobs: list[JobBody]


class BoardResponse(_Body):
    # `Last-Event-ID` for the stream that continues this board.
    position: str
    columns: list[ColumnBody]

    @classmethod
    def of(cls, board: Board) -> "BoardResponse":
        columns = [
            ColumnBody(stage=c.stage, total=c.total, jobs=[JobBody.of(job) for job in c.jobs])
            for c in board.columns
        ]
        return cls(position=str(board.position), columns=columns)


class JobsPage(_Body):
    jobs: list[JobBody]
    # `after` for the next page; null on the last one.
    next: uuid.UUID | None

    @classmethod
    def of(cls, jobs: Sequence[JobCard], *, limit: int) -> "JobsPage":
        following = jobs[-1].id if len(jobs) == limit else None
        return cls(jobs=[JobBody.of(job) for job in jobs], next=following)


class _Entry(_Body):
    position: str
    at: datetime


class CreatedEntry(_Entry):
    type: Literal[EventType.JOB_CREATED] = EventType.JOB_CREATED


class TransitionEntry(_Entry):
    type: Literal[EventType.JOB_TRANSITION] = EventType.JOB_TRANSITION
    seq: int
    name: TransitionName
    actor: Actor
    from_stage: Stage
    from_status: Status
    to_stage: Stage
    to_status: Status
    # Time in the state the job left.
    duration_ms: int
    review_round: int
    band: RiskBand | None
    pr: int | None


class AgentEntry(_Entry):
    type: Literal[EventType.AGENT_FINISHED] = EventType.AGENT_FINISHED
    stage: Stage
    agent: AgentName
    model: str
    outcome: RunOutcome
    is_error: bool
    turns: int
    duration_ms: int
    estimated_cost_usd: float
    # Null where the spine did not say.
    tools: ToolCalls | None
    busy: BusyCalls | None
    instructions: str | None
    claude_version: str | None
    tokens: Tokens | None
    box: BoxUse | None


class ChecksEntry(_Entry):
    type: Literal[EventType.CHECKS_FINISHED] = EventType.CHECKS_FINISHED
    stage: Stage
    outcome: ChecksOutcome
    duration_ms: int
    box: BoxUse | None


class TroubleEntry(_Entry):
    type: Literal[EventType.TROUBLE_RECORDED] = EventType.TROUBLE_RECORDED
    stage: Stage
    trouble: Trouble


class VerdictEntry(_Entry):
    type: Literal[EventType.VERDICT_RECORDED] = EventType.VERDICT_RECORDED
    lens: Lens
    review_round: int
    verdict: Verdict


class FindingsEntry(_Entry):
    type: Literal[EventType.FINDINGS_SETTLED] = EventType.FINDINGS_SETTLED
    lens: Lens
    review_round: int
    blockers: int
    majors: int
    minors: int
    refuted: int


class AnswerEntry(_Entry):
    type: Literal[EventType.ANSWER_CHECKED] = EventType.ANSWER_CHECKED
    stage: Stage
    agent: AgentName
    accepted: bool


type JudgementEntry = VerdictEntry | FindingsEntry | AnswerEntry
type EntryBody = (
    CreatedEntry | TransitionEntry | AgentEntry | ChecksEntry | TroubleEntry | JudgementEntry
)


def _judgement_entry(
    position: str, event: ReviewVerdict | FindingsSettled | AnswerChecked
) -> JudgementEntry:
    match event:
        case ReviewVerdict():
            return VerdictEntry(
                position=position,
                at=event.at,
                lens=event.lens,
                review_round=event.review_round,
                verdict=event.verdict,
            )
        case FindingsSettled():
            return FindingsEntry(
                position=position,
                at=event.at,
                lens=event.lens,
                review_round=event.review_round,
                blockers=event.blockers,
                majors=event.majors,
                minors=event.minors,
                refuted=event.refuted,
            )
        case AnswerChecked():
            return AnswerEntry(
                position=position,
                at=event.at,
                stage=event.stage,
                agent=event.agent,
                accepted=event.accepted,
            )


def _agent_entry(position: str, event: AgentRun) -> AgentEntry:
    return AgentEntry(
        position=position,
        at=event.at,
        stage=event.stage,
        agent=event.agent,
        model=event.model,
        outcome=event.outcome,
        is_error=event.is_error,
        turns=event.turns,
        duration_ms=event.duration_ms,
        estimated_cost_usd=float(event.estimated_cost_usd),
        tools=event.tools,
        busy=event.busy,
        instructions=event.instructions,
        claude_version=event.claude_version,
        tokens=event.tokens,
        box=event.box,
    )


def _entry(entry: HistoryEntry) -> EntryBody:
    event, position = entry.event, str(entry.position)
    match event:
        case StageTransition():
            return TransitionEntry(
                position=position,
                at=event.at,
                seq=event.seq,
                name=event.name,
                actor=event.actor,
                from_stage=event.from_stage,
                from_status=event.from_status,
                to_stage=event.to_stage,
                to_status=event.to_status,
                duration_ms=event.duration_ms,
                review_round=event.review_round,
                band=event.band,
                pr=event.pr,
            )
        case AgentRun():
            return _agent_entry(position, event)
        case ChecksRun():
            return ChecksEntry(
                position=position,
                at=event.at,
                stage=event.stage,
                outcome=event.outcome,
                duration_ms=event.duration_ms,
                box=event.box,
            )
        case TroubleRecorded():
            return TroubleEntry(
                position=position, at=event.at, stage=event.stage, trouble=event.trouble
            )
        case ReviewVerdict() | FindingsSettled() | AnswerChecked():
            return _judgement_entry(position, event)
        case JobCreated():
            return CreatedEntry(position=position, at=event.at)


class HistoryPage(_Body):
    entries: list[EntryBody]
    # `after` for the next page; null on the last one.
    next: str | None

    @classmethod
    def of(cls, entries: Sequence[HistoryEntry], *, limit: int) -> "HistoryPage":
        following = str(entries[-1].position) if len(entries) == limit else None
        return cls(entries=[_entry(entry) for entry in entries], next=following)


class SpendBody(_Body):
    runs: int
    estimated_cost_usd: float

    @classmethod
    def of(cls, spend: Spend) -> "SpendBody":
        return cls(runs=spend.runs, estimated_cost_usd=float(spend.estimated_cost_usd))


class ModelSpend(SpendBody):
    model: str


class StageSpend(SpendBody):
    stage: Stage


class DaySpend(SpendBody):
    day: date


class SpendingResponse(_Body):
    first: date
    last: date
    total: SpendBody
    by_model: list[ModelSpend]
    by_stage: list[StageSpend]
    by_day: list[DaySpend]

    @classmethod
    def of(cls, window: Window, spending: Spending) -> "SpendingResponse":
        def amounts(spend: Spend) -> dict[str, float]:
            return SpendBody.of(spend).model_dump()

        stages = [stage for stage in Stage if stage in spending.by_stage]
        return cls(
            first=window.first,
            last=window.last,
            total=SpendBody.of(spending.total),
            by_model=[
                ModelSpend.model_validate({"model": name, **amounts(spend)})
                for name, spend in sorted(spending.by_model.items())
            ],
            by_stage=[
                StageSpend.model_validate({"stage": s, **amounts(spending.by_stage[s])})
                for s in stages
            ],
            by_day=[
                DaySpend.model_validate({"day": day, **amounts(spend)})
                for day, spend in sorted(spending.by_day.items())
            ],
        )


class SpreadBody(_Body):
    median_seconds: float
    p90_seconds: float

    @classmethod
    def of(cls, spread: Spread) -> "SpreadBody":
        return cls(median_seconds=round(spread.median, 3), p90_seconds=round(spread.p90, 3))


class StageTimeBody(_Body):
    stage: Stage
    jobs: int
    working: SpreadBody
    waiting: SpreadBody


class CycleTimeResponse(_Body):
    first: date
    last: date
    jobs: int
    # Null when no job was done in the window.
    total: SpreadBody | None
    waiting: SpreadBody | None
    stages: list[StageTimeBody]

    @classmethod
    def of(cls, window: Window, cycle: CycleTime) -> "CycleTimeResponse":
        return cls(
            first=window.first,
            last=window.last,
            jobs=cycle.jobs,
            total=None if cycle.total is None else SpreadBody.of(cycle.total),
            waiting=None if cycle.waiting is None else SpreadBody.of(cycle.waiting),
            stages=[
                StageTimeBody(
                    stage=entry.stage,
                    jobs=entry.jobs,
                    working=SpreadBody.of(entry.working),
                    waiting=SpreadBody.of(entry.waiting),
                )
                for entry in cycle.stages
            ],
        )


class StreamData(_Body):
    """One stream message: what happened, and the job as it stands now."""

    type: EventType
    at: datetime
    job: JobBody

    @classmethod
    def of(cls, entry: FeedEntry) -> "StreamData":
        return cls(type=entry.type, at=entry.at, job=JobBody.of(entry.job))
