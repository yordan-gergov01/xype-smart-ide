"""The contract of the run store: the fake (unit) and the Postgres adapters (integration)
both run it (ADR-0047)."""

import random
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from backend.services.auth import UserStore
from backend.services.runs import RunQueries, RunStore
from common_lib.auth import Principal
from common_lib.evaluation import Share
from common_lib.factory import (
    Actor,
    AgentName,
    EventType,
    FactoryEvent,
    JobRef,
    RiskBand,
    Stage,
    StageTransition,
    Status,
    TransitionName,
)
from common_lib.runs import CycleTime, JobCard, JobFilter, Spend, Spread, Window
from common_lib.tuning import TOP_MODELS
from support.contracts.auth import new_user
from support.evaluated_jobs import COUNTED_BY_HAND, evaluated_jobs
from support.evaluation import NOTHING_COUNTED
from support.runs import OPUS, SONNET, JobScript, whole_job

START = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
DAY = Window(date(2026, 12, 1), date(2026, 12, 1))
ALL = JobFilter()


@dataclass(frozen=True)
class World:
    store: RunStore
    queries: RunQueries
    users: UserStore

    async def member(self, team: str | None = None) -> Principal:
        _, client_id = await new_user(self.users, team=team)
        stored = await self.users.find_credentials(client_id)
        assert stored is not None
        return stored.principal

    async def only_job(self, who: Principal) -> JobCard:
        (card,) = await self.queries.jobs(who.team_id, ALL, after=None, limit=10)
        return card


async def assert_a_whole_job_is_stored(world: World) -> None:
    who, events = await world.member(), whole_job(START)
    appended = await world.store.append(who, events)
    assert (list(appended.accepted), appended.ignored) == (events, 0)
    card = await world.only_job(who)
    assert (card.repository, card.issue, card.created_at) == ("acme/shop", 7, START)
    state = card.state
    assert (state.stage, state.status, state.seq) == (Stage.VERIFY, Status.DONE, 11)
    assert (state.rule_band, state.risk_band) == (RiskBand.MEDIUM, RiskBand.HIGH)
    assert (state.pr, state.review_round) == (52, 1)
    assert state.estimated_cost_usd == Decimal("3.75")
    assert state.finished_at == state.updated_at == START + timedelta(minutes=160)
    assert await world.queries.job(who.team_id, card.id) == card
    history = await world.queries.history(who.team_id, card.id, after=None, limit=100)
    assert [entry.event for entry in history] == events


async def assert_order_and_repeats_do_not_matter(world: World) -> None:
    in_order, shuffled = await world.member(), await world.member()
    events = whole_job(START)
    await world.store.append(in_order, events)
    mixed = [*events, *events]
    random.Random(5).shuffle(mixed)  # noqa: S311 - a test order, not a secret
    ignored = 0
    for start in range(0, len(mixed), 4):
        batch = mixed[start : start + 4]
        ignored += (await world.store.append(shuffled, batch)).ignored
    assert ignored == len(events)
    expected, card = await world.only_job(in_order), await world.only_job(shuffled)
    assert card.state == expected.state
    read = world.queries.history
    history = await read(shuffled.team_id, card.id, after=None, limit=100)
    assert [entry.event for entry in history] == events
    totals = [await world.queries.spending(w.team_id, DAY) for w in (in_order, shuffled)]
    assert totals[0] == totals[1]


async def assert_the_first_event_in_a_place_wins(world: World) -> None:
    who, events = await world.member(), whole_job(START)
    await world.store.append(who, events[:3])
    before = await world.only_job(who)
    accepted = events[2]
    assert isinstance(accepted, StageTransition)
    other = replace(accepted, event_id=uuid.uuid4(), to_status=Status.REJECTED)
    assert (await world.store.append(who, [other])).ignored == 1
    same_id = replace(accepted, seq=9, to_status=Status.REJECTED)
    assert (await world.store.append(who, [same_id])).ignored == 1
    assert await world.only_job(who) == before


async def assert_teams_never_meet(world: World) -> None:
    mine, theirs = await world.member(), await world.member()
    events = whole_job(START)
    await world.store.append(mine, events)
    card, queries, team = await world.only_job(mine), world.queries, theirs.team_id
    assert await queries.job(team, card.id) is None
    assert await queries.jobs(team, ALL, after=None, limit=10) == []
    assert await queries.jobs(team, ALL, after=card.id, limit=10) == []
    assert await queries.history(team, card.id, after=None, limit=10) == []
    assert await queries.feed(team, after=0, job_id=None, limit=10) == []
    assert await queries.feed(team, after=0, job_id=card.id, limit=10) == []
    assert await queries.position(team) == 0
    board = await queries.board(team, per_stage=10)
    assert (board.position, sum(column.total for column in board.columns)) == (0, 0)
    assert (await queries.spending(team, DAY)).total == Spend(0, Decimal(0))
    assert await queries.cycle_time(team, DAY) == CycleTime(0, None, None, ())
    assert (await world.store.append(theirs, events)).ignored == 0


async def assert_a_teammate_cannot_touch_a_job(world: World) -> None:
    team = f"team-{uuid.uuid4().hex}"
    mine, teammate = await world.member(team), await world.member(team)
    script = JobScript(START)
    await world.store.append(mine, [script.created()])
    before = await world.only_job(mine)
    script.wait(1)
    cancel = script.move(TransitionName.CANCEL, Stage.INTAKE, Status.REJECTED)
    await world.store.append(teammate, [cancel])
    assert await world.queries.job(mine.team_id, before.id) == before
    # Nor use up the ids of its events, which a teammate may be able to work out.
    script.wait(1)
    step = script.move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    assert (await world.store.append(teammate, [step])).ignored == 0
    assert (await world.store.append(mine, [step])).ignored == 0
    after = await world.queries.job(mine.team_id, before.id)
    assert after is not None
    assert after.state.stage is Stage.SPEC
    # The whole team sees both.
    assert len(await world.queries.jobs(mine.team_id, ALL, after=None, limit=10)) == 2


async def _three_jobs(world: World, who: Principal) -> Sequence[JobCard]:
    for index in range(3):
        script = JobScript(START + timedelta(hours=index), issue=index + 1)
        await world.store.append(who, [script.created()])
    return await world.queries.jobs(who.team_id, ALL, after=None, limit=10)


async def assert_the_board_shows_open_jobs_by_stage(world: World) -> None:
    who = await world.member()
    await world.store.append(who, whole_job(START, issue=99))
    cards = [card for card in await _three_jobs(world, who) if card.issue != 99]
    spec = JobScript(START, issue=50)
    spec.wait(1)
    await world.store.append(who, [spec.move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)])
    board = await world.queries.board(who.team_id, per_stage=2)
    assert [column.stage for column in board.columns] == list(Stage)
    columns = {column.stage: column for column in board.columns}
    assert columns[Stage.INTAKE].total == 3
    assert list(columns[Stage.INTAKE].jobs) == list(cards[:2])
    assert [card.issue for card in columns[Stage.SPEC].jobs] == [50]
    assert columns[Stage.MERGE].total == 0
    assert board.position == await world.queries.position(who.team_id)


async def assert_jobs_are_filtered_and_paged(world: World) -> None:
    who = await world.member()
    cards = await _three_jobs(world, who)
    assert [card.issue for card in cards] == [3, 2, 1]
    read, team = world.queries.jobs, who.team_id
    assert list(await read(team, ALL, after=cards[0].id, limit=1)) == [cards[1]]
    assert await read(team, ALL, after=cards[2].id, limit=10) == []
    assert await read(team, ALL, after=uuid.uuid4(), limit=10) == []
    assert len(await read(team, JobFilter(Stage.INTAKE, Status.ACTIVE), after=None, limit=9)) == 3
    assert await read(team, JobFilter(stage=Stage.SPEC), after=None, limit=9) == []
    assert await read(team, JobFilter(status=Status.DONE), after=None, limit=9) == []


async def assert_history_is_paged_by_event_time(world: World) -> None:
    who, events = await world.member(), whole_job(START)
    await world.store.append(who, list(reversed(events)))
    card, read = await world.only_job(who), world.queries.history
    times, after = [], None
    while page := await read(who.team_id, card.id, after=after, limit=4):
        times += [entry.event.at for entry in page]
        after = page[-1].position
    assert times == [event.at for event in events]


async def assert_the_feed_resumes_from_a_position(world: World) -> None:
    who, events = await world.member(), whole_job(START)
    await world.store.append(who, events[:3])
    start = await world.queries.position(who.team_id)
    await world.store.append(who, events[3:])
    other = JobScript(START, issue=8)
    await world.store.append(who, [other.created()])
    feed, team = world.queries.feed, who.team_id
    entries = await feed(team, after=start, job_id=None, limit=100)
    assert [entry.at for entry in entries] == [event.at for event in events[3:]] + [START]
    positions = [entry.position for entry in entries]
    assert positions == sorted(set(positions))
    assert min(positions) > start
    assert entries[0].type is EventType.AGENT_FINISHED
    # Every entry carries the job as it stands now, not as it was.
    assert entries[0].job.state.status is Status.DONE
    rest = await feed(team, after=positions[3], job_id=None, limit=2)
    assert [entry.position for entry in rest] == positions[4:6]
    only = await feed(team, after=0, job_id=entries[-1].job.id, limit=100)
    assert [entry.position for entry in only] == [positions[-1]]


async def assert_spending_adds_up_three_ways(world: World) -> None:
    who = await world.member()
    await world.store.append(who, whole_job(START))
    late = JobScript(datetime(2026, 12, 1, 23, 59, tzinfo=UTC), issue=8)
    today = late.ran(AgentName.INTAKE, OPUS, "0.10")
    late.wait(2)
    tomorrow = late.ran(AgentName.INTAKE, OPUS, "0.000001")
    await world.store.append(who, [today, tomorrow])
    day_one = await world.queries.spending(who.team_id, DAY)
    assert day_one.total == Spend(5, Decimal("3.85"))
    assert day_one.by_model == {
        "claude-fable-5-2": Spend(1, Decimal("0.25")),
        OPUS: Spend(3, Decimal("3.10")),
        SONNET: Spend(1, Decimal("0.50")),
    }
    assert day_one.by_stage == {
        Stage.INTAKE: Spend(2, Decimal("0.35")),
        Stage.SPEC: Spend(1, Decimal(1)),
        Stage.BUILD: Spend(1, Decimal(2)),
        Stage.REVIEW: Spend(1, Decimal("0.50")),
    }
    two_days = await world.queries.spending(who.team_id, replace(DAY, last=date(2026, 12, 2)))
    assert two_days.by_day == {
        date(2026, 12, 1): Spend(5, Decimal("3.85")),
        date(2026, 12, 2): Spend(1, Decimal("0.000001")),
    }


async def assert_the_verify_stage_is_stored(world: World) -> None:
    """Merged work goes on to `verify`; the database CHECKs know its words (migration 0003)."""
    who, job, name = await world.member(), JobScript(START), TransitionName
    events: list[FactoryEvent] = [
        job.move(name.MERGE_DONE, Stage.VERIFY, actor=Actor.HUMAN),
        job.ran(AgentName.VERIFIER, SONNET, "0.50"),
        job.move(name.VERIFY_FAILED, Stage.VERIFY, Status.NEEDS_HUMAN),
        job.move(name.RESUME, Stage.VERIFY, actor=Actor.HUMAN),
        job.move(name.VERIFY_WAIVED, Stage.VERIFY, Status.DONE, actor=Actor.HUMAN),
    ]
    assert list((await world.store.append(who, events)).accepted) == events
    state = (await world.only_job(who)).state
    assert (state.stage, state.status) == (Stage.VERIFY, Status.DONE)
    for issue, ending in ((8, name.VERIFY_PASSED), (9, name.VERIFY_SKIPPED)):
        other = JobScript(START, issue=issue)
        last = other.move(ending, Stage.VERIFY, Status.DONE)
        assert (await world.store.append(who, [last])).accepted == [last]


async def assert_the_tests_stage_is_stored(world: World) -> None:
    """The builder refuses its tests, then a review does (migration 0004)."""
    who, job, name = await world.member(), JobScript(START), TransitionName
    events: list[FactoryEvent] = [
        job.move(name.SPEC_APPROVED, Stage.TESTS, actor=Actor.HUMAN),
        job.ran(AgentName.TEST_WRITER, SONNET, "0.50"),
        job.move(name.TESTS_WRITTEN, Stage.BUILD),
        job.move(name.BUILD_DISPUTED, Stage.TESTS),
        job.move(name.REVIEW_TESTS_WEAK, Stage.TESTS),
    ]
    assert list((await world.store.append(who, events)).accepted) == events
    assert (await world.only_job(who)).state.stage is Stage.TESTS


async def assert_spending_names_a_bounded_number_of_models(world: World) -> None:
    who, script = await world.member(), JobScript(START)
    runs = [
        script.ran(AgentName.BUILDER, f"claude-made-up-{index:02d}", str(100 - index))
        for index in range(TOP_MODELS + 5)
    ]
    await world.store.append(who, runs)
    spending = await world.queries.spending(who.team_id, DAY)
    assert len(spending.by_model) == TOP_MODELS + 1
    assert spending.by_model["other"] == Spend(5, Decimal(80 + 79 + 78 + 77 + 76))
    assert sum(spend.runs for spend in spending.by_model.values()) == spending.total.runs


async def assert_cycle_time_separates_work_from_waiting(world: World) -> None:
    who = await world.member()
    await world.store.append(who, whole_job(START))
    slow = JobScript(START, issue=8)
    slow.wait(180)
    merged = slow.move(TransitionName.MERGE_DONE, Stage.VERIFY)
    unfinished = JobScript(START, issue=9)
    unfinished.wait(600)
    open_step = unfinished.move(TransitionName.INTAKE_ACCEPTED, Stage.SPEC)
    await world.store.append(who, [merged, open_step])
    cycle = await world.queries.cycle_time(who.team_id, DAY)
    assert cycle.jobs == 2
    # 100 and 180 minutes; 60 and 0 of them waiting for a person.
    assert cycle.total == Spread(140 * 60, 172 * 60)
    assert cycle.waiting == Spread(30 * 60, 54 * 60)
    stages = {entry.stage: entry for entry in cycle.stages}
    assert list(stages) == [stage for stage in Stage if stage is not Stage.VERIFY]
    assert (stages[Stage.INTAKE].jobs, stages[Stage.INTAKE].working.median) == (2, 91 * 60)
    approval = stages[Stage.SPEC_APPROVAL]
    assert (approval.working.median, approval.waiting.median) == (0, 20 * 60)
    empty = Window(date(2026, 12, 2), date(2026, 12, 3))
    assert await world.queries.cycle_time(who.team_id, empty) == CycleTime(0, None, None, ())


async def assert_a_cycle_ends_with_the_merge(world: World) -> None:
    """What follows the merge, such as days of waiting for a deployment, changes nothing."""
    who, job, name = await world.member(), JobScript(START), TransitionName
    job.wait(30)
    merged = job.move(name.MERGE_DONE, Stage.VERIFY, actor=Actor.HUMAN)
    await world.store.append(who, [merged])
    read, team = world.queries.cycle_time, who.team_id
    before = await read(team, DAY)
    assert (before.jobs, before.total) == (1, Spread(30 * 60, 30 * 60))
    job.wait(3 * 24 * 60)
    stuck = job.move(name.VERIFY_FAILED, Stage.VERIFY, Status.NEEDS_HUMAN)
    job.wait(24 * 60)
    closed = job.move(name.VERIFY_WAIVED, Stage.VERIFY, Status.DONE, actor=Actor.HUMAN)
    await world.store.append(who, [stuck, closed])
    assert await read(team, DAY) == before
    assert (await read(team, Window(date(2026, 12, 2), date(2026, 12, 9)))).jobs == 0


async def assert_recreated_jobs_stay_apart(world: World) -> None:
    """The same issue again, after its job folder was deleted: a job of its own."""
    who = await world.member()
    first, second = JobScript(START), JobScript(START + timedelta(days=1))
    await world.store.append(who, [first.created(), second.created()])
    cards = await world.queries.jobs(who.team_id, ALL, after=None, limit=10)
    assert [card.created_at for card in cards] == [second.ref.created_at, first.ref.created_at]
    assert second.ref == JobRef("acme/shop", 7, START + timedelta(days=1))


async def assert_the_evaluation_matches_a_count_by_hand(world: World) -> None:
    who = await world.member()
    # Backwards: a job is what its events say, not the order in which they came.
    await world.store.append(who, list(reversed(evaluated_jobs(START))))
    report = await world.queries.evaluation(who.team_id, DAY)
    assert report == COUNTED_BY_HAND
    stranger = await world.member()
    assert await world.queries.evaluation(stranger.team_id, DAY) == NOTHING_COUNTED


async def assert_every_help_of_a_person_counts(world: World) -> None:
    """Each word that says a person helped is enough by itself."""
    words = (
        TransitionName.RESUME,
        TransitionName.SPEC_CHANGES_REQUESTED,
        TransitionName.LIMIT_RAISED,
        TransitionName.CHECKS_AGAIN,
    )
    for word in words:
        who, job = await world.member(), JobScript(START)
        helped = job.move(word, Stage.BUILD, actor=Actor.HUMAN)
        merged = job.move(TransitionName.MERGE_DONE, Stage.VERIFY, actor=Actor.HUMAN)
        await world.store.append(who, [helped, merged])
        report = await world.queries.evaluation(who.team_id, DAY)
        assert report.jobs.untouched == Share(0, 1), word
        assert (report.merged_work, report.rejected_cost_usd) == (None, None)


CONTRACT: tuple[Callable[[World], Awaitable[None]], ...] = (
    assert_a_whole_job_is_stored,
    assert_the_verify_stage_is_stored,
    assert_the_tests_stage_is_stored,
    assert_order_and_repeats_do_not_matter,
    assert_the_first_event_in_a_place_wins,
    assert_teams_never_meet,
    assert_a_teammate_cannot_touch_a_job,
    assert_the_board_shows_open_jobs_by_stage,
    assert_jobs_are_filtered_and_paged,
    assert_history_is_paged_by_event_time,
    assert_the_feed_resumes_from_a_position,
    assert_spending_adds_up_three_ways,
    assert_spending_names_a_bounded_number_of_models,
    assert_cycle_time_separates_work_from_waiting,
    assert_a_cycle_ends_with_the_merge,
    assert_recreated_jobs_stay_apart,
    assert_the_evaluation_matches_a_count_by_hand,
    assert_every_help_of_a_person_counts,
)
