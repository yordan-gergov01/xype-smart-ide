"""The system report in SQL (`common_lib.system` says what each number means)."""

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, fields
from typing import Any

from sqlalchemy import ColumnElement, ColumnExpressionArgument, func, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from backend.dal.runs.job_facts import TOLD
from backend.dal.runs.reports import spread, within
from common_lib.factory import (
    HUMAN_STATUSES,
    OPEN_STATUSES,
    BusyCalls,
    RunOutcome,
    Stage,
    Status,
    TransitionName,
    Trouble,
)
from common_lib.models import (
    AgentRun,
    BoxUse,
    Job,
    JobEvent,
    Project,
    StageTransition,
    TroubleRecorded,
)
from common_lib.runs import Spread, Window
from common_lib.system import Queued, SignCount, StageLoad, SystemReport, SystemSign
from common_lib.tuning import MAX_CHOICES


@dataclass(frozen=True, slots=True)
class _Source:
    # reason: Any - any of the ledger's detail tables
    table: Any
    shows: ColumnExpressionArgument[bool]
    # Which rows could have shown it; None where only the bad ones are recorded.
    told: ColumnExpressionArgument[bool] | None = None


def _run(outcome: RunOutcome, told: ColumnExpressionArgument[bool] | None = None) -> _Source:
    known = AgentRun.outcome.is_not(None) if told is None else told
    return _Source(AgentRun, AgentRun.outcome == outcome, known)


_SOURCES: Mapping[SystemSign, _Source] = {
    **{
        SystemSign(trouble.value): _Source(TroubleRecorded, TroubleRecorded.trouble == trouble)
        for trouble in Trouble
    },
    SystemSign.INSTALL_FAILED: _Source(BoxUse, ~BoxUse.installed, BoxUse.installed.is_not(None)),
    SystemSign.OUT_OF_MEMORY: _Source(
        BoxUse, BoxUse.out_of_memory.is_(true()), BoxUse.out_of_memory.is_not(None)
    ),
    SystemSign.JOB_LIMIT: _Source(
        StageTransition, StageTransition.name == TransitionName.LIMIT_REACHED
    ),
    SystemSign.MAX_TURNS: _run(RunOutcome.MAX_TURNS),
    SystemSign.MAX_BUDGET: _run(RunOutcome.MAX_BUDGET),
    SystemSign.TIME_LIMIT: _run(RunOutcome.TIME_LIMIT, TOLD),
    SystemSign.RATE_LIMIT: _Source(AgentRun, AgentRun.busy_rate_limit > 0, TOLD),
    SystemSign.OVERLOADED: _Source(AgentRun, AgentRun.busy_overloaded > 0, TOLD),
    SystemSign.SERVER_ERROR: _Source(AgentRun, AgentRun.busy_server_error > 0, TOLD),
    SystemSign.OTHER_REFUSAL: _Source(AgentRun, AgentRun.busy_other > 0, TOLD),
}


@dataclass(frozen=True, slots=True)
class _Scope:
    team_id: uuid.UUID
    window: Window
    repository: str | None

    def events(self, query: Any) -> Any:
        # reason: Any - selects of any columns of any of the detail tables
        """Limits a query that has `JobEvent` to the team, the window and the project."""
        query = query.where(JobEvent.team_id == self.team_id, within(JobEvent.at, self.window))
        if self.repository is None:
            return query
        return (
            query.join(Job, Job.id == JobEvent.job_id)
            .join(Project, Project.id == Job.project_id)
            .where(Project.repository == self.repository)
        )


async def _signs(session: AsyncSession, scope: _Scope) -> dict[SystemSign, SignCount]:
    """One scan per table, whatever the number of its signs."""
    found: dict[SystemSign, SignCount] = {}
    for table in {id(source.table): source.table for source in _SOURCES.values()}.values():
        signs = [sign for sign, source in _SOURCES.items() if source.table is table]
        columns: list[ColumnElement[Any]] = []
        for sign in signs:
            source = _SOURCES[sign]
            columns += [
                func.count().filter(source.shows),
                func.count(JobEvent.job_id.distinct()).filter(source.shows),
                func.count().filter(source.shows if source.told is None else source.told),
            ]
        query = select(*columns).select_from(table)
        query = query.join(JobEvent, JobEvent.position == table.position)
        counts = iter((await session.execute(scope.events(query))).one())
        for sign, times, jobs, of in zip(signs, counts, counts, counts, strict=False):
            told = None if _SOURCES[sign].told is None else of
            found[sign] = SignCount(times, jobs, told)
    return {sign: found[sign] for sign in SystemSign}


def shows(sign: SystemSign, team_id: uuid.UUID, window: Window) -> ColumnElement[bool]:
    """Whether a job showed the sign in the window; what `_signs` counts as `jobs`."""
    source = _SOURCES[sign]
    return (
        select(source.table.position)
        .join(JobEvent, JobEvent.position == source.table.position)
        .where(
            JobEvent.job_id == Job.id,
            JobEvent.team_id == team_id,
            within(JobEvent.at, window),
            source.shows,
        )
        .correlate(Job)
        .exists()
    )


async def _stages(session: AsyncSession, scope: _Scope) -> list[StageLoad]:
    seconds = StageTransition.duration_ms / 1000.0
    waits = StageTransition.from_status.in_(HUMAN_STATUSES)
    query = (
        select(
            JobEvent.job_id,
            StageTransition.from_stage.label("stage"),
            func.coalesce(func.sum(seconds).filter(~waits), 0).label("active"),
            func.coalesce(func.sum(seconds).filter(waits), 0).label("waiting"),
        )
        .join(JobEvent, JobEvent.position == StageTransition.position)
        .group_by(JobEvent.job_id, StageTransition.from_stage)
    )
    times = scope.events(query).subquery().c
    rows = await session.execute(
        select(times.stage, func.count(), *spread(times.active), *spread(times.waiting)).group_by(
            times.stage
        )
    )
    loads = [
        StageLoad(
            Stage(stage), jobs, Spread(float(a50), float(a90)), Spread(float(w50), float(w90))
        )
        for stage, jobs, a50, a90, w50, w90 in rows
    ]
    return sorted(loads, key=lambda load: list(Stage).index(load.stage))


async def _queue(session: AsyncSession, scope: _Scope) -> list[Queued]:
    query = (
        select(Job.stage, Job.status, func.count(), func.min(Job.updated_at))
        .join(Project, Project.id == Job.project_id)
        .where(Project.team_id == scope.team_id, Job.status.in_(OPEN_STATUSES))
        .group_by(Job.stage, Job.status)
    )
    if scope.repository is not None:
        query = query.where(Project.repository == scope.repository)
    queue = [
        Queued(Stage(stage), Status(status), jobs, oldest)
        for stage, status, jobs, oldest in await session.execute(query)
    ]
    order: Iterable[object] = (*Stage, *Status)
    place = {word: index for index, word in enumerate(order)}
    return sorted(queue, key=lambda entry: (place[entry.stage], place[entry.status]))


async def _repeated(session: AsyncSession, scope: _Scope) -> BusyCalls | None:
    sums = [func.sum(getattr(AgentRun, f"busy_{field.name}")) for field in fields(BusyCalls)]
    query = select(*sums).join(JobEvent, JobEvent.position == AgentRun.position)
    counts = (await session.execute(scope.events(query))).one()
    return None if None in counts else BusyCalls(*(int(count) for count in counts))


async def system_report(
    session: AsyncSession, team_id: uuid.UUID, window: Window, repository: str | None
) -> SystemReport:
    scope = _Scope(team_id, window, repository)
    middle = func.percentile_cont(0.5).within_group(BoxUse.install_ms)
    installs = select(middle).join(JobEvent, JobEvent.position == BoxUse.position)
    install_ms = (await session.execute(scope.events(installs))).scalar_one()
    projects = (
        select(Project.repository)
        .where(Project.team_id == team_id)
        .order_by(Project.repository.collate("C"))
        .limit(MAX_CHOICES)
    )
    return SystemReport(
        stages=await _stages(session, scope),
        queue=await _queue(session, scope),
        signs=await _signs(session, scope),
        repeated=await _repeated(session, scope),
        median_install_seconds=None if install_ms is None else install_ms / 1000,
        repositories=(await session.scalars(projects)).all(),
    )
