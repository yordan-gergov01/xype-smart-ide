"""The run store's seams (ADR-0047). Adapters live in `backend.dal.runs` and
`backend.core.metrics`; the fakes and the shared contract suite in tests/support."""

import uuid
from collections.abc import Sequence
from typing import Protocol

from common_lib.auth import Principal
from common_lib.evaluation import Behind, Evaluation, EvaluationFilter
from common_lib.factory import FactoryEvent
from common_lib.runs import (
    Appended,
    Board,
    CycleTime,
    FeedEntry,
    HistoryEntry,
    JobCard,
    JobFilter,
    Spending,
    Window,
)
from common_lib.system import SystemReport, SystemSign


class RunStore(Protocol):
    """Writes events. Raises `DependencyUnavailableError` when unreachable."""

    async def append(self, reporter: Principal, events: Sequence[FactoryEvent]) -> Appended:
        """All of `events` or, on an error, none. An event the job already has, by its
        id or its place in the job's history, is ignored: the first one wins.
        Creates the project and the job when an event is the first to name them; a job
        belongs to the user who reported it. Within a team, positions grow in commit order.
        """
        ...


class RunQueries(Protocol):
    """Reads, always within one team. Another team's job is `None` or an empty page.
    Raises `DependencyUnavailableError` when unreachable."""

    async def position(self, team_id: uuid.UUID) -> int:
        """The team's newest ledger position; 0 without events."""
        ...

    async def board(self, team_id: uuid.UUID, *, per_stage: int) -> Board:
        """Open jobs, newest first in each stage. The board's position is read before its
        jobs, so a feed that starts there misses nothing."""
        ...

    async def jobs(
        self, team_id: uuid.UUID, where: JobFilter, *, after: uuid.UUID | None, limit: int
    ) -> Sequence[JobCard]:
        """Newest first; the page after the job `after`."""
        ...

    async def job(self, team_id: uuid.UUID, job_id: uuid.UUID) -> JobCard | None: ...

    async def history(
        self, team_id: uuid.UUID, job_id: uuid.UUID, *, after: int | None, limit: int
    ) -> Sequence[HistoryEntry]:
        """Oldest first by the events' own time (`common_lib.runs.history_order` breaks
        ties), whatever order they arrived in; the page after the entry `after`."""
        ...

    async def feed(
        self, team_id: uuid.UUID, *, after: int, job_id: uuid.UUID | None, limit: int
    ) -> Sequence[FeedEntry]:
        """Events after a position, in order, each with its job as it stands now."""
        ...

    async def spending(self, team_id: uuid.UUID, window: Window) -> Spending:
        """The costliest `TOP_MODELS` models by name, the rest together as `other`."""
        ...

    async def cycle_time(self, team_id: uuid.UUID, window: Window) -> CycleTime:
        """Over the jobs that were done within the window."""
        ...

    async def evaluation(
        self, team_id: uuid.UUID, window: Window, where: EvaluationFilter
    ) -> Evaluation:
        """Over the jobs merged or rejected within the window, with their whole history."""
        ...

    async def evaluated(
        self,
        team_id: uuid.UUID,
        window: Window,
        where: EvaluationFilter,
        behind: Behind | None,
        *,
        after: uuid.UUID | None,
        limit: int,
    ) -> Sequence[JobCard]:
        """The jobs the evaluation counts, or those behind one of its numbers; paged as
        `jobs` is."""
        ...

    async def system(
        self, team_id: uuid.UUID, window: Window, repository: str | None
    ) -> SystemReport:
        """What happened within the window, in every job, and the open jobs as of now."""
        ...

    async def showing(
        self,
        team_id: uuid.UUID,
        window: Window,
        sign: SystemSign,
        *,
        repository: str | None,
        after: uuid.UUID | None,
        limit: int,
    ) -> Sequence[JobCard]:
        """The jobs that showed the sign within the window; paged as `jobs` is."""
        ...


class FactoryMetrics(Protocol):
    """Factory metrics with fixed, low-cardinality labels (rule 08)."""

    def accepted(self, event: FactoryEvent) -> None:
        """One newly stored event."""
        ...

    def ignored(self, count: int) -> None:
        """Repeated events."""
        ...

    def streams(self, open_streams: int) -> None:
        """How many live streams this process serves."""
        ...
