"""`POST /api/v1/events`: a spine reports what its jobs did (ADR-0047).

The contract is in docs/interfaces.md. It is strict: an unknown field, word or shape
refuses the whole batch, so nothing but reviewed metadata can enter the hub (rule 07).
"""

import re
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import (
    AwareDatetime,
    BeforeValidator,
    Field,
    StrictBool,
    field_validator,
    model_validator,
)

from backend.api.dependencies.auth import get_claims
from backend.api.dependencies.services import get_run_service
from backend.api.run_facts import (
    BoxBody,
    BusyBody,
    Count,
    Millis,
    StrictBody,
    TokensBody,
    ToolsBody,
    value_of,
)
from backend.services.runs import RunService
from common_lib.auth import AccessClaims
from common_lib.factory import (
    BAND_TRANSITIONS,
    INSTRUCTIONS_PATTERN,
    JIRA_KEY_PATTERN,
    MODEL_PATTERN,
    REPOSITORY_PATTERN,
    VERSION_PATTERN,
    Actor,
    AgentName,
    AgentRun,
    AnswerChecked,
    ChecksOutcome,
    ChecksRun,
    FactoryEvent,
    FindingsSettled,
    JobCreated,
    JobRef,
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

router = APIRouter(prefix="/api/v1", tags=["events"])

MAX_EVENTS = 100
_ISO_TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d:\d\d)", re.ASCII)
# Before the factory existed; it keeps every date far from the calendar's edge.
EARLIEST = datetime(2025, 1, 1, tzinfo=UTC)


def _iso_text(value: object) -> object:
    """Only ISO 8601 text: Pydantic would also read numbers as Unix time."""
    if not isinstance(value, str) or _ISO_TIME.fullmatch(value) is None:
        raise ValueError("expected an ISO 8601 time with an offset")
    return value


type Time = Annotated[AwareDatetime, BeforeValidator(_iso_text), Field(ge=EARLIEST)]
# GitHub numbers issues and pull requests together; the spine takes at most ten digits.
type Number = Annotated[int, Field(strict=True, ge=1, le=9_999_999_999)]


type JiraKey = Annotated[str, Field(strict=True, pattern=JIRA_KEY_PATTERN)]


class JobRefBody(StrictBody):
    repository: str = Field(pattern=REPOSITORY_PATTERN)
    issue: Number | JiraKey
    created_at: Time

    @field_validator("repository")
    @classmethod
    def _not_a_folder(cls, value: str) -> str:
        if value.endswith(("/.", "/..")):
            raise ValueError("not a repository name")
        return value

    def value(self) -> JobRef:
        return JobRef(self.repository, self.issue, self.created_at)


class _Event(StrictBody):
    event_id: uuid.UUID
    job: JobRefBody
    at: Time


class JobCreatedBody(_Event):
    type: Literal["job.created"]

    def event(self) -> FactoryEvent:
        return JobCreated(self.event_id, self.job.value(), self.at)


class LeftBody(StrictBody):
    stage: Stage
    status: Status
    since: Time


class EnteredBody(StrictBody):
    stage: Stage
    status: Status


class TransitionBody(_Event):
    type: Literal["job.transition"]
    seq: Annotated[int, Field(strict=True, ge=1, le=100_000)]
    name: TransitionName
    actor: Actor
    left: LeftBody
    entered: EnteredBody
    review_round: Count
    band: RiskBand | None = None
    pr: Number | None = None

    @model_validator(mode="after")
    def _fields_fit_the_transition(self) -> "TransitionBody":
        if (self.band is not None) != (self.name in BAND_TRANSITIONS):
            raise ValueError("a band goes with gate.passed and risk.assessed, and only there")
        if self.pr is not None and self.name is not TransitionName.PR_OPENED:
            raise ValueError("a pull request number goes with pr.opened only")
        return self

    def event(self) -> FactoryEvent:
        return StageTransition(
            event_id=self.event_id,
            job=self.job.value(),
            at=self.at,
            seq=self.seq,
            name=self.name,
            actor=self.actor,
            from_stage=self.left.stage,
            from_status=self.left.status,
            since=self.left.since,
            to_stage=self.entered.stage,
            to_status=self.entered.status,
            review_round=self.review_round,
            band=self.band,
            pr=self.pr,
        )


class AgentFinishedBody(_Event):
    type: Literal["agent.finished"]
    stage: Stage
    agent: AgentName
    model: str = Field(pattern=MODEL_PATTERN)
    outcome: RunOutcome
    is_error: StrictBool
    turns: Count
    duration_ms: Millis
    estimated_cost_usd: Annotated[float, Field(strict=True, ge=0, le=10_000, allow_inf_nan=False)]
    # A spine from before 2026-12-30 does not send these.
    tools: ToolsBody | None = None
    busy: BusyBody | None = None
    instructions: Annotated[str, Field(pattern=INSTRUCTIONS_PATTERN)] | None = None
    claude_version: Annotated[str, Field(pattern=VERSION_PATTERN)] | None = None
    tokens: TokensBody | None = None
    box: BoxBody | None = None

    def event(self) -> FactoryEvent:
        return AgentRun(
            event_id=self.event_id,
            job=self.job.value(),
            at=self.at,
            stage=self.stage,
            agent=self.agent,
            model=self.model,
            outcome=self.outcome,
            is_error=self.is_error,
            turns=self.turns,
            duration_ms=self.duration_ms,
            # A JavaScript number has more decimals than an estimate needs.
            estimated_cost_usd=Decimal(f"{self.estimated_cost_usd:.6f}"),
            tools=value_of(self.tools),
            busy=value_of(self.busy),
            instructions=self.instructions,
            claude_version=self.claude_version,
            tokens=value_of(self.tokens),
            box=value_of(self.box),
        )


class ChecksBody(_Event):
    type: Literal["checks.finished"]
    stage: Stage
    outcome: ChecksOutcome
    duration_ms: Millis
    box: BoxBody | None = None

    def event(self) -> FactoryEvent:
        return ChecksRun(
            event_id=self.event_id,
            job=self.job.value(),
            at=self.at,
            stage=self.stage,
            outcome=self.outcome,
            duration_ms=self.duration_ms,
            box=value_of(self.box),
        )


class TroubleBody(_Event):
    type: Literal["trouble.recorded"]
    stage: Stage
    trouble: Trouble

    def event(self) -> FactoryEvent:
        return TroubleRecorded(self.event_id, self.job.value(), self.at, self.stage, self.trouble)


class VerdictBody(_Event):
    type: Literal["verdict.recorded"]
    lens: Lens
    review_round: Count
    verdict: Verdict

    def event(self) -> FactoryEvent:
        return ReviewVerdict(
            self.event_id, self.job.value(), self.at, self.lens, self.review_round, self.verdict
        )


class FindingsBody(_Event):
    type: Literal["findings.settled"]
    lens: Lens
    review_round: Count
    blockers: Count
    majors: Count
    minors: Count
    refuted: Count

    @model_validator(mode="after")
    def _only_what_was_raised_is_refuted(self) -> "FindingsBody":
        if self.refuted > self.blockers + self.majors:
            raise ValueError("more findings refuted than raised")
        return self

    def event(self) -> FactoryEvent:
        return FindingsSettled(
            event_id=self.event_id,
            job=self.job.value(),
            at=self.at,
            lens=self.lens,
            review_round=self.review_round,
            blockers=self.blockers,
            majors=self.majors,
            minors=self.minors,
            refuted=self.refuted,
        )


class AnswerBody(_Event):
    type: Literal["answer.checked"]
    stage: Stage
    agent: AgentName
    accepted: StrictBool

    def event(self) -> FactoryEvent:
        return AnswerChecked(
            self.event_id, self.job.value(), self.at, self.stage, self.agent, self.accepted
        )


type EventBody = Annotated[
    JobCreatedBody
    | TransitionBody
    | AgentFinishedBody
    | VerdictBody
    | ChecksBody
    | TroubleBody
    | FindingsBody
    | AnswerBody,
    Field(discriminator="type"),
]


class EventsRequest(StrictBody):
    events: list[EventBody] = Field(min_length=1, max_length=MAX_EVENTS)


class EventsResponse(StrictBody):
    accepted: int
    ignored: int


@router.post("/events", response_model=EventsResponse)
async def post_events(
    body: EventsRequest,
    claims: Annotated[AccessClaims, Depends(get_claims)],
    service: Annotated[RunService, Depends(get_run_service)],
) -> EventsResponse:
    """Stores a batch, all or nothing; repeated events are counted and ignored."""
    appended = await service.ingest(claims.principal, [event.event() for event in body.events])
    return EventsResponse(accepted=len(appended.accepted), ignored=appended.ignored)
