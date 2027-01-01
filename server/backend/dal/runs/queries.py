"""Reads of the run store in Postgres (`RunQueries`, ADR-0047). Every statement names the
team; another team's rows are never reached."""

import uuid
from collections.abc import Sequence

from sqlalchemy import Select, case, func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from backend.dal.runs.evaluation import evaluation
from backend.dal.runs.job_facts import ended_jobs, job_facts
from backend.dal.runs.reports import cycle_time, spending
from backend.dal.runs.rows import card_of, event_of, issue_of
from backend.dal.runs.system import shows, system_report
from backend.dal.transactions import report, transaction
from common_lib.evaluation import Behind, Evaluation, EvaluationFilter
from common_lib.factory import OPEN_STATUSES, EventType, JobRef, Stage
from common_lib.models import (
    AgentRun,
    AnswerChecked,
    BoxUse,
    ChecksRun,
    FindingsSettled,
    Job,
    JobEvent,
    Project,
    ReviewVerdict,
    StageTransition,
    TroubleRecorded,
)
from common_lib.runs import (
    HISTORY_RANK,
    Board,
    BoardColumn,
    CycleTime,
    FeedEntry,
    HistoryEntry,
    JobCard,
    JobFilter,
    Spending,
    Window,
)
from common_lib.system import SystemReport, SystemSign

# `common_lib.runs.history_order` in SQL.
_HISTORY_ORDER = (
    JobEvent.at.label("at"),
    case(HISTORY_RANK, value=JobEvent.type).label("rank"),
    func.coalesce(JobEvent.seq, 0).label("place"),
    JobEvent.event_id.label("event_id"),
)


def _cards(team_id: uuid.UUID) -> Select[Job, str]:
    return (
        select(Job, Project.repository)
        .join(Project, Project.id == Job.project_id)
        .where(Project.team_id == team_id)
    )


def _page(
    query: Select[Job, str], team_id: uuid.UUID, after: uuid.UUID | None, limit: int
) -> Select[Job, str]:
    """The newest first; the page after the job `after`."""
    query = query.order_by(Job.created_at.desc(), Job.id.desc()).limit(limit)
    if after is None:
        return query
    place = (
        select(Job.created_at, Job.id)
        .join(Project, Project.id == Job.project_id)
        .where(Project.team_id == team_id, Job.id == after)
        .subquery()
    )
    return query.join(
        place, tuple_(Job.created_at, Job.id) < tuple_(place.c.created_at, place.c.id)
    )


async def _position(session: AsyncSession, team_id: uuid.UUID) -> int:
    newest = select(func.max(JobEvent.position)).where(JobEvent.team_id == team_id)
    return (await session.execute(newest)).scalar_one() or 0


class SqlRunQueries:
    def __init__(self, sessions: async_sessionmaker[AsyncSession]) -> None:
        self._sessions = sessions

    async def position(self, team_id: uuid.UUID) -> int:
        async with transaction(self._sessions) as session:
            return await _position(session, team_id)

    async def board(self, team_id: uuid.UUID, *, per_stage: int) -> Board:
        newest_first = (Job.created_at.desc(), Job.id.desc())
        ranked = (
            select(
                Job.id,
                func.row_number().over(partition_by=Job.stage, order_by=newest_first).label("rank"),
                func.count().over(partition_by=Job.stage).label("total"),
            )
            .join(Project, Project.id == Job.project_id)
            .where(Project.team_id == team_id, Job.status.in_(OPEN_STATUSES))
            .subquery()
        )
        query = (
            _cards(team_id)
            .add_columns(ranked.c.total)
            .join(ranked, ranked.c.id == Job.id)
            .where(ranked.c.rank <= per_stage)
            .order_by(ranked.c.rank)
        )
        async with transaction(self._sessions) as session:
            position = await _position(session, team_id)
            rows = (await session.execute(query)).all()
        cards: dict[Stage, list[JobCard]] = {stage: [] for stage in Stage}
        totals: dict[Stage, int] = {}
        for job, repository, total in rows:
            stage = Stage(job.stage)
            cards[stage].append(card_of(job, repository))
            totals[stage] = total
        columns = [BoardColumn(stage, totals.get(stage, 0), cards[stage]) for stage in Stage]
        return Board(position, columns)

    async def jobs(
        self, team_id: uuid.UUID, where: JobFilter, *, after: uuid.UUID | None, limit: int
    ) -> Sequence[JobCard]:
        query = _page(_cards(team_id), team_id, after, limit)
        if where.stage is not None:
            query = query.where(Job.stage == where.stage)
        if where.status is not None:
            query = query.where(Job.status == where.status)
        return await self._read(query)

    async def _read(self, query: Select[Job, str]) -> Sequence[JobCard]:
        async with report(self._sessions) as session:
            return [card_of(job, name) for job, name in (await session.execute(query))]

    async def job(self, team_id: uuid.UUID, job_id: uuid.UUID) -> JobCard | None:
        async with transaction(self._sessions) as session:
            row = (await session.execute(_cards(team_id).where(Job.id == job_id))).one_or_none()
        return None if row is None else card_of(row[0], row[1])

    async def history(
        self, team_id: uuid.UUID, job_id: uuid.UUID, *, after: int | None, limit: int
    ) -> Sequence[HistoryEntry]:
        mine = (JobEvent.team_id == team_id, JobEvent.job_id == job_id)
        query = (
            select(
                JobEvent,
                Project.repository,
                Job.issue,
                Job.created_at,
                StageTransition,
                AgentRun,
                ReviewVerdict,
                ChecksRun,
                TroubleRecorded,
                FindingsSettled,
                AnswerChecked,
                BoxUse,
            )
            .join(Job, Job.id == JobEvent.job_id)
            .join(Project, Project.id == Job.project_id)
            .outerjoin(StageTransition, StageTransition.position == JobEvent.position)
            .outerjoin(AgentRun, AgentRun.position == JobEvent.position)
            .outerjoin(ReviewVerdict, ReviewVerdict.position == JobEvent.position)
            .outerjoin(ChecksRun, ChecksRun.position == JobEvent.position)
            .outerjoin(TroubleRecorded, TroubleRecorded.position == JobEvent.position)
            .outerjoin(FindingsSettled, FindingsSettled.position == JobEvent.position)
            .outerjoin(AnswerChecked, AnswerChecked.position == JobEvent.position)
            .outerjoin(BoxUse, BoxUse.position == JobEvent.position)
            .where(*mine)
            .order_by(*_HISTORY_ORDER)
            .limit(limit)
        )
        if after is not None:
            place = select(*_HISTORY_ORDER).where(*mine, JobEvent.position == after).subquery()
            query = query.join(place, tuple_(*_HISTORY_ORDER) > tuple_(*place.c))
        async with transaction(self._sessions) as session:
            rows = (await session.execute(query)).all()
        return [
            HistoryEntry(
                ledger.position,
                event_of(
                    ledger,
                    JobRef(name, issue_of(issue), created),
                    next((detail for detail in details if detail is not None), None),
                    box,
                ),
            )
            for ledger, name, issue, created, *details, box in rows
        ]

    async def feed(
        self, team_id: uuid.UUID, *, after: int, job_id: uuid.UUID | None, limit: int
    ) -> Sequence[FeedEntry]:
        query = (
            select(JobEvent.position, JobEvent.type, JobEvent.at, Job, Project.repository)
            .join(Job, Job.id == JobEvent.job_id)
            .join(Project, Project.id == Job.project_id)
            .where(JobEvent.team_id == team_id, JobEvent.position > after)
            .order_by(JobEvent.position)
            .limit(limit)
        )
        if job_id is not None:
            query = query.where(JobEvent.job_id == job_id)
        async with transaction(self._sessions) as session:
            rows = (await session.execute(query)).all()
        return [
            FeedEntry(position, EventType(kind), at, card_of(job, repository))
            for position, kind, at, job, repository in rows
        ]

    async def spending(self, team_id: uuid.UUID, window: Window) -> Spending:
        async with report(self._sessions) as session:
            return await spending(session, team_id, window)

    async def cycle_time(self, team_id: uuid.UUID, window: Window) -> CycleTime:
        async with report(self._sessions) as session:
            return await cycle_time(session, team_id, window)

    async def evaluation(
        self, team_id: uuid.UUID, window: Window, where: EvaluationFilter
    ) -> Evaluation:
        async with report(self._sessions) as session:
            return await evaluation(session, team_id, window, where)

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
        facts = job_facts(ended_jobs(team_id, window, where))
        query = (
            _page(_cards(team_id), team_id, after, limit)
            .join(facts, facts.c.job_id == Job.id)
            .where(facts.c.current)
        )
        if behind is not None:
            query = query.where(facts.c[behind.measure.value].is_(behind.hit))
        return await self._read(query)

    async def system(
        self, team_id: uuid.UUID, window: Window, repository: str | None
    ) -> SystemReport:
        async with report(self._sessions) as session:
            return await system_report(session, team_id, window, repository)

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
        query = _page(_cards(team_id), team_id, after, limit).where(shows(sign, team_id, window))
        if repository is not None:
            query = query.where(Project.repository == repository)
        return await self._read(query)
