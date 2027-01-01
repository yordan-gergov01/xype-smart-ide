"""What the run store returns: values shared by the runs service and its adapters."""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

from common_lib.errors import XypeError
from common_lib.factory import (
    EventType,
    FactoryEvent,
    IssueRef,
    JobState,
    Stage,
    Status,
    event_seq,
    event_type,
)

# Within one millisecond what a stage did comes before the transition it led to.
HISTORY_RANK = {
    EventType.JOB_CREATED: 0,
    EventType.AGENT_FINISHED: 1,
    EventType.ANSWER_CHECKED: 2,
    EventType.VERDICT_RECORDED: 3,
    EventType.CHECKS_FINISHED: 4,
    EventType.TROUBLE_RECORDED: 5,
    EventType.FINDINGS_SETTLED: 6,
    EventType.JOB_TRANSITION: 7,
}


class RunsError(XypeError):
    """Base of the run store's errors. Messages are fixed; none repeats input."""


class InvalidRunRequestError(RunsError):
    """An event or a query no caller should send: a time in the future, a bad window."""


class JobNotFoundError(RunsError):
    """No such job in the caller's team; another team's job looks the same."""

    def __init__(self) -> None:
        super().__init__("job not found")


@dataclass(frozen=True, slots=True)
class Appended:
    accepted: Sequence[FactoryEvent]
    ignored: int


@dataclass(frozen=True, slots=True)
class JobCard:
    """One job as the board shows it."""

    id: uuid.UUID
    repository: str
    issue: IssueRef
    created_at: datetime
    state: JobState


@dataclass(frozen=True, slots=True)
class JobFilter:
    stage: Stage | None = None
    status: Status | None = None


@dataclass(frozen=True, slots=True)
class BoardColumn:
    stage: Stage
    total: int
    jobs: Sequence[JobCard]


@dataclass(frozen=True, slots=True)
class Board:
    position: int
    columns: Sequence[BoardColumn]


@dataclass(frozen=True, slots=True)
class HistoryEntry:
    position: int
    event: FactoryEvent


def history_order(event: FactoryEvent) -> tuple[datetime, int, int, uuid.UUID]:
    """A job's history order; nothing in it depends on when an event arrived."""
    return event.at, HISTORY_RANK[event_type(event)], event_seq(event) or 0, event.event_id


@dataclass(frozen=True, slots=True)
class FeedEntry:
    position: int
    type: EventType
    at: datetime
    job: JobCard


@dataclass(frozen=True, slots=True)
class Window:
    """Whole days in UTC, both included."""

    first: date
    last: date

    @property
    def end(self) -> date:
        """The day after the last one."""
        return self.last + timedelta(days=1)

    @property
    def before(self) -> "Window":
        """The same number of days, right before."""
        last = self.first - timedelta(days=1)
        return Window(last - (self.last - self.first), last)


@dataclass(frozen=True, slots=True)
class Spend:
    runs: int
    estimated_cost_usd: Decimal


@dataclass(frozen=True, slots=True)
class Spending:
    """Estimated cost of the agent runs in a window, three ways; days in UTC."""

    total: Spend
    by_model: dict[str, Spend]
    by_stage: dict[Stage, Spend]
    by_day: dict[date, Spend]


@dataclass(frozen=True, slots=True)
class Spread:
    """Seconds, over jobs."""

    median: float
    p90: float


@dataclass(frozen=True, slots=True)
class StageTime:
    stage: Stage
    jobs: int
    working: Spread
    waiting: Spread


@dataclass(frozen=True, slots=True)
class CycleTime:
    """How long merged jobs took, from their creation to the merge; `verify` comes after it
    and is not counted. `waiting` is the time a job spent waiting for a person; `working` is
    the rest. None without jobs."""

    jobs: int
    total: Spread | None
    waiting: Spread | None
    stages: Sequence[StageTime]
