"""The run store's adapters meet the shared contract against Postgres (migrated, app
role), plus what only a database can get wrong: concurrency and CHECKs (ADR-0047)."""

import asyncio
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from dataclasses import replace
from datetime import timedelta
from decimal import Decimal

import pytest
from prometheus_client import CollectorRegistry
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from support.auth import FakeRateLimiter
from support.clock import FakeClock
from support.contracts import reports
from support.contracts import runs as contract
from support.database import Database, alembic, app_sessions, postgres
from support.runs import JobScript, whole_job

from backend.core.metrics import PrometheusFactoryMetrics
from backend.dal.auth import SqlUserStore
from backend.dal.runs import SqlRunQueries, SqlRunStore
from backend.dal.transactions import report
from backend.services.runs import RunDependencies, RunService
from common_lib.errors import DependencyUnavailableError, InvalidValueError
from common_lib.evaluation import Evaluation, EvaluationFilter
from common_lib.factory import (
    AgentName,
    ChecksOutcome,
    FactoryEvent,
    Lens,
    RunOutcome,
    Stage,
    Status,
    TransitionName,
    Trouble,
    Verdict,
)
from common_lib.models import Team
from common_lib.runs import Window

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def database() -> Iterator[Database]:
    with postgres() as db:
        alembic(db, ("upgrade", "head"))
        yield db


@pytest.fixture
async def sessions(database: Database) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    async with app_sessions(database) as factory:
        yield factory


@pytest.fixture
def world(sessions: async_sessionmaker[AsyncSession]) -> contract.World:
    return contract.World(SqlRunStore(sessions), SqlRunQueries(sessions), SqlUserStore(sessions))


@pytest.mark.parametrize("check", [*contract.CONTRACT, *reports.CONTRACT], ids=lambda c: c.__name__)
async def test_run_store_contract(
    world: contract.World, check: Callable[[contract.World], Awaitable[None]]
) -> None:
    await check(world)


async def test_concurrent_spines_lose_and_repeat_nothing(world: contract.World) -> None:
    """Many writers of one team, some sending the same batch twice, while a feed reads: it
    sees every event exactly once, so no position ever appears behind the reader."""
    who = await world.member()
    jobs = [whole_job(contract.START, issue=issue) for issue in range(1, 9)]
    seen: list[int] = []

    async def follow() -> None:
        while len(seen) < sum(map(len, jobs)):
            after = seen[-1] if seen else 0
            entries = await world.queries.feed(who.team_id, after=after, job_id=None, limit=7)
            seen.extend(entry.position for entry in entries)

    async with asyncio.timeout(30), asyncio.TaskGroup() as group:
        group.create_task(follow())
        for events in jobs * 2:
            group.create_task(world.store.append(who, events))
    assert seen == sorted(set(seen))
    assert len(seen) == sum(map(len, jobs))
    cards = await world.queries.jobs(who.team_id, contract.ALL, after=None, limit=100)
    assert {card.state.estimated_cost_usd for card in cards} == {Decimal("3.75")}


async def test_a_writer_waits_for_the_teams_lock(
    world: contract.World, sessions: async_sessionmaker[AsyncSession]
) -> None:
    who, other = await world.member(), await world.member()
    async with sessions.begin() as session:
        await session.execute(
            select(Team.id).where(Team.id == who.team_id).with_for_update(key_share=True)
        )
        write = asyncio.create_task(world.store.append(who, whole_job(contract.START)))
        # Three writes of another team, one after another, take longer than one of ours.
        for issue in range(1, 4):
            await world.store.append(other, whole_job(contract.START, issue=issue))
        assert not write.done(), "the store wrote without the team's lock"
    assert (await write).ignored == 0


async def test_the_checks_accept_every_word_of_the_vocabularies(world: contract.World) -> None:
    who, script = await world.member(), JobScript(contract.START)
    step = script.move(TransitionName.RESUME, Stage.INTAKE)
    run = script.ran(AgentName.INTAKE, "other", "0")
    verdict = script.verdict(Lens.CODE, Verdict.PASS)
    steps = [
        *(replace(step, name=name) for name in TransitionName),
        *(replace(step, to_stage=stage) for stage in Stage),
        *(replace(step, to_status=status) for status in Status),
    ]
    steps = [replace(s, event_id=uuid.uuid4(), seq=seq) for seq, s in enumerate(steps, start=1)]
    runs = [
        *(replace(run, event_id=uuid.uuid4(), agent=agent) for agent in AgentName),
        *(replace(run, event_id=uuid.uuid4(), outcome=outcome) for outcome in RunOutcome),
    ]
    checks = [
        replace(script.checked(outcome), stage=stage)
        for outcome in ChecksOutcome
        for stage in (Stage.TESTS, Stage.GATE)
    ]
    troubles = [
        *(script.troubled(trouble) for trouble in Trouble),
        *(replace(script.troubled(Trouble.LOCK), stage=stage) for stage in Stage),
    ]
    verdicts = [
        *(replace(verdict, event_id=uuid.uuid4(), lens=lens) for lens in Lens),
        *(replace(verdict, event_id=uuid.uuid4(), verdict=word) for word in Verdict),
    ]
    judged: list[FactoryEvent] = [
        *(script.settled(lens, majors=1, refuted=1) for lens in Lens),
        *(script.answered(agent) for agent in AgentName),
        *(replace(script.answered(AgentName.INTAKE), stage=stage) for stage in Stage),
    ]
    events: list[FactoryEvent] = [*steps, *runs, *verdicts, *checks, *troubles, *judged]
    assert (await world.store.append(who, events)).ignored == 0


async def test_the_database_refuses_text_that_is_not_metadata(world: contract.World) -> None:
    """The last line of defence: even past the API's checks, no free text gets in, and a
    refused batch leaves nothing behind."""
    who, script = await world.member(), JobScript(contract.START)
    model = script.ran(AgentName.INTAKE, "src/billing.py", "0")
    run = script.ran(AgentName.INTAKE, "opus", "0")
    instructions = replace(run, instructions="You are a careful builder")
    version = replace(run, claude_version="2.1 src/billing.py")
    repository = JobScript(contract.START, repository="fix the login bug").created()
    refuted = script.settled(Lens.CODE, majors=1, refuted=2)
    negative = script.settled(Lens.CODE, minors=-1)
    for refused in (model, repository, instructions, version, refuted, negative):
        with pytest.raises(InvalidValueError):
            await world.store.append(who, [script.created(), refused])
    assert await world.queries.position(who.team_id) == 0


async def test_a_total_too_large_to_store_is_the_senders_error(world: contract.World) -> None:
    """Not "unavailable", which a spine would retry forever."""
    who, script = await world.member(), JobScript(contract.START)
    huge = [script.ran(AgentName.BUILDER, "opus", "99999999") for _ in range(2)]
    with pytest.raises(InvalidValueError):
        await world.store.append(who, huge)


async def test_a_full_batch_is_quick(world: contract.World) -> None:
    who, script = await world.member(), JobScript(contract.START)
    batch = [
        script.move(TransitionName.RESUME, Stage.BUILD) for _ in range(100) if script.wait(0.1)
    ]
    started = asyncio.get_running_loop().time()
    await world.store.append(who, batch)
    assert asyncio.get_running_loop().time() - started < 5
    assert (await world.only_job(who)).state.updated_at > contract.START + timedelta(minutes=9)


class _Stuck(SqlRunQueries):
    """Its evaluation waits in the database, as one over too many events would."""

    def __init__(self, sessions: async_sessionmaker[AsyncSession]) -> None:
        super().__init__(sessions)
        self._own = sessions

    async def evaluation(
        self, team_id: uuid.UUID, window: Window, where: EvaluationFilter
    ) -> Evaluation:
        async with report(self._own) as session:
            await session.execute(text("SELECT pg_sleep(30)"))
        raise AssertionError("the deadline did not come")


async def test_a_report_past_its_deadline_leaves_nothing_behind(
    world: contract.World, sessions: async_sessionmaker[AsyncSession]
) -> None:
    who, stuck = await world.member(), _Stuck(sessions)
    service = RunService(
        RunDependencies(world.store, stuck),
        limiter=FakeRateLimiter(),
        metrics=PrometheusFactoryMetrics(CollectorRegistry()),
        clock=FakeClock(contract.START),
        events_per_minute=1,
        report_seconds=0.5,
    )
    with pytest.raises(DependencyUnavailableError):
        await service.evaluation(who, contract.DAY, EvaluationFilter())
    sleeping = text(
        "SELECT count(*) FROM pg_stat_activity"
        " WHERE query LIKE 'SELECT pg_sleep%' AND state <> 'idle'"
    )
    async with asyncio.timeout(5):
        while True:
            async with sessions() as session:
                if (await session.execute(sleeping)).scalar_one() == 0:
                    break
            await asyncio.sleep(0.05)
    assert (await service.spending(who, contract.DAY)).total.runs == 0


async def test_the_database_ends_a_report_that_nobody_waits_for(
    sessions: async_sessionmaker[AsyncSession],
) -> None:
    async with report(sessions) as session:
        limit = await session.execute(text("SHOW statement_timeout"))
        isolation = await session.execute(text("SHOW transaction_isolation"))
        assert (limit.scalar_one(), isolation.scalar_one()) == ("12s", "repeatable read")
    async with sessions() as session:
        # Only for that transaction: the next user of the connection has none.
        assert (await session.execute(text("SHOW statement_timeout"))).scalar_one() == "0"
