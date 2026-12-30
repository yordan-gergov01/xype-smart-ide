"""Takes in factory events and answers the dashboard's questions, within one team."""

import asyncio
import uuid
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import structlog

from backend.services.auth import RateLimiter
from backend.services.runs.ports import FactoryMetrics, RunQueries, RunStore
from common_lib.auth import Principal, RateLimitedError
from common_lib.clock import Clock
from common_lib.errors import DependencyUnavailableError
from common_lib.evaluation import Behind, Evaluation, EvaluationFilter
from common_lib.factory import FactoryEvent, StageTransition
from common_lib.runs import (
    Appended,
    Board,
    CycleTime,
    HistoryEntry,
    InvalidRunRequestError,
    JobCard,
    JobFilter,
    JobNotFoundError,
    Spending,
    Window,
)
from common_lib.system import SystemReport, SystemSign
from common_lib.tuning import (
    CLOCK_AHEAD,
    CONCURRENT_REPORTS,
    DEFAULT_WINDOW_DAYS,
    MAX_WINDOW_DAYS,
    REPORT_SECONDS,
)

logger = structlog.get_logger(__name__)

MINUTE = 60


def _latest(event: FactoryEvent) -> datetime:
    """The latest of the times an event carries."""
    since = event.since if isinstance(event, StageTransition) else event.at
    return max(event.at, event.job.created_at, since)


@dataclass(frozen=True, slots=True)
class RunDependencies:
    """The adapters the feature uses; wired in the composition root."""

    store: RunStore
    queries: RunQueries


class RunService:
    def __init__(
        self,
        deps: RunDependencies,
        *,
        limiter: RateLimiter,
        metrics: FactoryMetrics,
        clock: Clock,
        events_per_minute: int,
        report_seconds: float = REPORT_SECONDS,
    ) -> None:
        self._deps = deps
        self._limiter = limiter
        self._metrics = metrics
        self._clock = clock
        self._events_per_minute = events_per_minute
        # Reports read a year of a team's events; logins share the same few connections.
        self._reports = asyncio.Semaphore(CONCURRENT_REPORTS)
        self._report_seconds = report_seconds

    @asynccontextmanager
    async def _report(self) -> AsyncIterator[RunQueries]:
        """A place to read a report from. One that takes too long gives its place back."""
        try:
            async with asyncio.timeout(self._report_seconds), self._reports:
                yield self._deps.queries
        except TimeoutError:
            raise DependencyUnavailableError("report") from None

    async def ingest(self, reporter: Principal, events: Sequence[FactoryEvent]) -> Appended:
        """Stores a batch, all or nothing. Late, repeated and out-of-order events are fine;
        an event from the future is refused."""
        now = self._clock.now()
        if any(_latest(event) > now + CLOCK_AHEAD for event in events):
            raise InvalidRunRequestError("an event is in the future")
        decision = await self._limiter.acquire(
            f"events:{reporter.user_id}",
            limit=self._events_per_minute,
            period_seconds=MINUTE,
            now=now,
            cost=len(events),
        )
        if not decision.allowed:
            raise RateLimitedError(decision.retry_after_seconds)
        appended = await self._deps.store.append(reporter, events)
        for event in appended.accepted:
            self._metrics.accepted(event)
        self._metrics.ignored(appended.ignored)
        logger.info(
            "runs.events.stored",
            user_id=str(reporter.user_id),
            accepted=len(appended.accepted),
            ignored=appended.ignored,
        )
        return appended

    async def board(self, caller: Principal, *, per_stage: int) -> Board:
        return await self._deps.queries.board(caller.team_id, per_stage=per_stage)

    async def jobs(
        self, caller: Principal, where: JobFilter, *, after: uuid.UUID | None, limit: int
    ) -> Sequence[JobCard]:
        return await self._deps.queries.jobs(caller.team_id, where, after=after, limit=limit)

    async def job(self, caller: Principal, job_id: uuid.UUID) -> JobCard:
        job = await self._deps.queries.job(caller.team_id, job_id)
        if job is None:
            raise JobNotFoundError
        return job

    async def history(
        self, caller: Principal, job_id: uuid.UUID, *, after: int | None, limit: int
    ) -> Sequence[HistoryEntry]:
        await self.job(caller, job_id)
        return await self._deps.queries.history(caller.team_id, job_id, after=after, limit=limit)

    async def spending(self, caller: Principal, window: Window) -> Spending:
        async with self._report() as queries:
            return await queries.spending(caller.team_id, window)

    async def cycle_time(self, caller: Principal, window: Window) -> CycleTime:
        async with self._report() as queries:
            return await queries.cycle_time(caller.team_id, window)

    async def evaluation(
        self, caller: Principal, window: Window, where: EvaluationFilter
    ) -> Evaluation:
        async with self._report() as queries:
            return await queries.evaluation(caller.team_id, window, where)

    async def evaluated(
        self,
        caller: Principal,
        window: Window,
        where: EvaluationFilter,
        behind: Behind | None,
        *,
        after: uuid.UUID | None,
        limit: int,
    ) -> Sequence[JobCard]:
        async with self._report() as queries:
            return await queries.evaluated(
                caller.team_id, window, where, behind, after=after, limit=limit
            )

    async def system(
        self, caller: Principal, window: Window, repository: str | None
    ) -> SystemReport:
        async with self._report() as queries:
            return await queries.system(caller.team_id, window, repository)

    async def showing(
        self,
        caller: Principal,
        window: Window,
        sign: SystemSign,
        *,
        repository: str | None,
        after: uuid.UUID | None,
        limit: int,
    ) -> Sequence[JobCard]:
        async with self._report() as queries:
            return await queries.showing(
                caller.team_id, window, sign, repository=repository, after=after, limit=limit
            )

    def window(self, first: date | None, last: date | None) -> Window:
        """The asked days, or the 30 up to `last` (today when it is not given)."""
        last = last or self._clock.now().date()
        # Checked before any arithmetic: a date at the end of the calendar would overflow.
        if last.year > self._clock.now().year + 1 or last.year < 2000:
            raise InvalidRunRequestError("a window outside the calendar")
        first = first or last - timedelta(days=DEFAULT_WINDOW_DAYS - 1)
        if not 0 <= (last - first).days < MAX_WINDOW_DAYS:
            raise InvalidRunRequestError("a window that is reversed or too long")
        return Window(first, last)
