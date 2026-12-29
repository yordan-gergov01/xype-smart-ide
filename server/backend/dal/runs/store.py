"""Writes factory events to Postgres (`RunStore`, ADR-0047)."""

import uuid
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import asdict

from sqlalchemy import insert, select, text, tuple_, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from backend.dal.runs.rows import detail_row, state_of
from backend.dal.transactions import transaction
from common_lib.auth import Principal
from common_lib.factory import FactoryEvent, JobRef, JobState, event_seq, event_type
from common_lib.models import Job, JobEvent, Project, Team
from common_lib.runs import Appended
from common_lib.tuning import LOCK_TIMEOUT_MS

type _Jobs = dict[JobRef, tuple[uuid.UUID, JobState]]


class SqlRunStore:
    def __init__(self, sessions: async_sessionmaker[AsyncSession]) -> None:
        self._sessions = sessions

    async def append(self, reporter: Principal, events: Sequence[FactoryEvent]) -> Appended:
        async with transaction(self._sessions) as session:
            await _lock_team(session, reporter.team_id)
            jobs = await _jobs(session, reporter, {event.job for event in events})
            unknown = await _without_known_ids(session, jobs, events)
            fresh = await _without_taken_places(session, jobs, unknown)
            if fresh:
                await _insert_events(session, reporter.team_id, jobs, fresh)
                await _update_states(session, jobs, fresh)
        return Appended(accepted=fresh, ignored=len(events) - len(fresh))


async def _lock_team(session: AsyncSession, team_id: uuid.UUID) -> None:
    """One writer per team until the commit. Ledger positions are handed out at insert but
    become visible at commit; without the lock a feed could pass a position that is still
    uncommitted and never see it. It also makes the checks below free of races. The mode
    does not block inserts that only reference the team (new users). A writer that waits
    too long gives its connection back and the spine tries again (503)."""
    # The value is this module's own number; SET takes no bound parameter.
    # nosemgrep: avoid-sqlalchemy-text
    await session.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT_MS}ms'"))
    await session.execute(select(Team.id).where(Team.id == team_id).with_for_update(key_share=True))


async def _without_known_ids(
    session: AsyncSession, jobs: _Jobs, events: Sequence[FactoryEvent]
) -> list[FactoryEvent]:
    ids = {(jobs[event.job][0], event.event_id) for event in events}
    stored = await session.execute(
        select(JobEvent.job_id, JobEvent.event_id).where(
            tuple_(JobEvent.job_id, JobEvent.event_id).in_(list(ids))
        )
    )
    known = {(row.job_id, row.event_id) for row in stored}
    unknown: list[FactoryEvent] = []
    for event in events:
        key = (jobs[event.job][0], event.event_id)
        if key not in known:
            known.add(key)
            unknown.append(event)
    return unknown


async def _projects(
    session: AsyncSession, team_id: uuid.UUID, repositories: Iterable[str]
) -> dict[str, uuid.UUID]:
    names = sorted(set(repositories))
    await session.execute(
        upsert(Project)
        .values([{"team_id": team_id, "repository": name} for name in names])
        .on_conflict_do_nothing()
    )
    rows = await session.execute(
        select(Project.repository, Project.id).where(
            Project.team_id == team_id, Project.repository.in_(names)
        )
    )
    return {row.repository: row.id for row in rows}


async def _jobs(session: AsyncSession, reporter: Principal, refs: set[JobRef]) -> _Jobs:
    """The reporter's jobs behind `refs`, created where missing."""
    if not refs:
        return {}
    projects = await _projects(session, reporter.team_id, (ref.repository for ref in refs))
    keys = {(projects[ref.repository], ref.issue, ref.created_at): ref for ref in refs}
    await session.execute(
        upsert(Job)
        .values(
            [
                {
                    "project_id": project_id,
                    "reported_by": reporter.user_id,
                    "issue": issue,
                    "created_at": created_at,
                    **asdict(JobState.new(created_at)),
                }
                for project_id, issue, created_at in keys
            ]
        )
        .on_conflict_do_nothing()
    )
    rows = await session.execute(
        select(Job).where(
            Job.reported_by == reporter.user_id,
            tuple_(Job.project_id, Job.issue, Job.created_at).in_(list(keys)),
        )
    )
    return {
        keys[job.project_id, job.issue, job.created_at]: (job.id, state_of(job))
        for job in rows.scalars()
    }


async def _without_taken_places(
    session: AsyncSession, jobs: _Jobs, events: Sequence[FactoryEvent]
) -> list[FactoryEvent]:
    wanted = {
        (jobs[event.job][0], seq) for event in events if (seq := event_seq(event)) is not None
    }
    rows = await session.execute(
        select(JobEvent.job_id, JobEvent.seq).where(
            tuple_(JobEvent.job_id, JobEvent.seq).in_(list(wanted))
        )
    )
    taken = {(row.job_id, row.seq) for row in rows}
    free: list[FactoryEvent] = []
    for event in events:
        seq = event_seq(event)
        place = (jobs[event.job][0], seq)
        if seq is not None and place in taken:
            continue
        taken.add(place)
        free.append(event)
    return free


async def _insert_events(
    session: AsyncSession, team_id: uuid.UUID, jobs: _Jobs, events: Sequence[FactoryEvent]
) -> None:
    ledger = [
        {
            "team_id": team_id,
            "job_id": jobs[event.job][0],
            "event_id": event.event_id,
            "type": event_type(event),
            "seq": event_seq(event),
            "at": event.at,
        }
        for event in events
    ]
    positions = await session.scalars(
        insert(JobEvent).returning(JobEvent.position, sort_by_parameter_order=True), ledger
    )
    details: dict[type, list[Mapping[str, object]]] = {}
    for position, event in zip(positions.all(), events, strict=True):
        detail = detail_row(position, event)
        if detail is not None:
            table, row = detail
            details.setdefault(table, []).append(row)
    for table, rows in details.items():
        await session.execute(insert(table), rows)


async def _update_states(
    session: AsyncSession, jobs: _Jobs, events: Sequence[FactoryEvent]
) -> None:
    changed: dict[uuid.UUID, JobState] = {}
    for event in events:
        job_id, stored = jobs[event.job]
        changed[job_id] = changed.get(job_id, stored).after(event)
    for job_id, state in changed.items():
        await session.execute(update(Job).where(Job.id == job_id).values(**asdict(state)))
