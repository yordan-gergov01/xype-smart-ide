"""The contract of the reports and of the lists behind their numbers. The fake (unit) and the
Postgres adapter (integration) both run it."""

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import replace
from datetime import datetime, timedelta

from common_lib.auth import Principal
from common_lib.evaluation import Behind, Ending, EvaluationFilter, Measure, Share
from common_lib.factory import (
    Actor,
    AgentName,
    BoxUse,
    BusyCalls,
    FactoryEvent,
    RiskBand,
    RunOutcome,
    Stage,
    Status,
    TransitionName,
)
from common_lib.runs import JobCard, Window
from common_lib.system import Queued, SignCount, SystemSign
from support.contracts.runs import DAY, START, World
from support.evaluated_jobs import COUNTED_BY_HAND, NOTHING_COUNTED, evaluated_jobs
from support.runs import OPUS, SONNET, JobScript, measured, whole_job

ALL = EvaluationFilter()


async def _counted(world: World) -> Principal:
    who = await world.member()
    # Backwards: a job is what its events say, not the order in which they came.
    await world.store.append(who, list(reversed(evaluated_jobs(START))))
    return who


async def assert_the_evaluation_matches_a_count_by_hand(world: World) -> None:
    who = await _counted(world)
    report = await world.queries.evaluation(who.team_id, DAY, ALL)
    assert report == COUNTED_BY_HAND
    stranger = await world.member()
    assert await world.queries.evaluation(stranger.team_id, DAY, ALL) == NOTHING_COUNTED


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
        jobs = (await world.queries.evaluation(who.team_id, DAY, ALL)).jobs
        assert jobs.shares[Measure.UNTOUCHED] == Share(0, 1), word
        assert (jobs.merged_work, jobs.rejected_cost_usd) == (None, None)


def _merged(
    issue: int, repository: str, runs: Sequence[tuple[Stage, AgentName, str]]
) -> list[FactoryEvent]:
    job = JobScript(START, repository=repository, issue=issue)
    ran = [replace(job.ran(agent, model, "1"), stage=stage) for stage, agent, model in runs]
    return [
        *ran,
        job.move(TransitionName.MERGE_DONE, Stage.VERIFY, actor=Actor.HUMAN),
    ]


def _two_projects() -> list[FactoryEvent]:
    builder, reviewer = AgentName.BUILDER, AgentName.REVIEWER_CODE
    rejected = JobScript(START, repository="acme/pay", issue=4)
    return [
        # The builder and Opus meet in the first job only: in the second they are two runs.
        *_merged(1, "acme/shop", [(Stage.BUILD, builder, OPUS)]),
        *_merged(2, "acme/shop", [(Stage.BUILD, builder, SONNET), (Stage.REVIEW, reviewer, OPUS)]),
        *_merged(3, "acme/pay", [(Stage.BUILD, builder, SONNET)]),
        rejected.move(TransitionName.CANCEL, Stage.INTAKE, Status.REJECTED, actor=Actor.HUMAN),
    ]


async def assert_filters_choose_jobs_and_runs(world: World) -> None:
    who = await world.member()
    await world.store.append(who, _two_projects())
    builder = AgentName.BUILDER
    expected: dict[EvaluationFilter, tuple[list[int], int]] = {
        ALL: ([4, 3, 2, 1], 4),
        EvaluationFilter(repository="acme/pay"): ([4, 3], 1),
        EvaluationFilter(ending=Ending.REJECTED): ([4], 0),
        EvaluationFilter(ending=Ending.MERGED): ([3, 2, 1], 4),
        EvaluationFilter(agent=builder): ([3, 2, 1], 3),
        EvaluationFilter(agent=builder, model=OPUS): ([1], 1),
        EvaluationFilter(agent=builder, stage=Stage.REVIEW): ([], 0),
        EvaluationFilter(stage=Stage.REVIEW): ([2], 1),
        EvaluationFilter(repository="acme/shop", model=SONNET): ([2], 1),
    }
    for where, (issues, runs) in expected.items():
        report = await world.queries.evaluation(who.team_id, DAY, where)
        jobs = await _behind(world, who, where)
        assert sorted((card.issue for card in jobs), reverse=True) == issues, where
        assert report.jobs.merged + report.jobs.rejected == len(issues), where
        assert sum(agent.runs for agent in report.agents) == runs, where
        assert sum(version.runs for version in report.versions) == runs, where
        # A filter never takes away the other choices.
        assert report.choices.repositories == ["acme/pay", "acme/shop"]
        assert report.choices.models == [OPUS, SONNET]


async def _behind(
    world: World, who: Principal, where: EvaluationFilter, behind: Behind | None = None
) -> Sequence[JobCard]:
    return await world.queries.evaluated(who.team_id, DAY, where, behind, after=None, limit=100)


async def assert_every_number_leads_to_its_jobs(world: World) -> None:
    who = await _counted(world)
    for where in (ALL, EvaluationFilter(agent=AgentName.BUILDER)):
        jobs = (await world.queries.evaluation(who.team_id, DAY, where)).jobs
        assert len(await _behind(world, who, where)) == jobs.merged + jobs.rejected
        for measure, share in jobs.shares.items():
            hits = await _behind(world, who, where, Behind(measure, hit=True))
            others = await _behind(world, who, where, Behind(measure, hit=False))
            assert (len(hits), len(others)) == (share.hits, share.of - share.hits), measure
    hard = await _behind(world, who, ALL, Behind(Measure.NO_PROGRESS, hit=True))
    assert [card.issue for card in hard] == [2]


async def assert_the_lists_are_paged(world: World) -> None:
    who = await _counted(world)
    every = [card.id for card in await _behind(world, who, ALL)]
    read, after = [], None
    while page := await world.queries.evaluated(who.team_id, DAY, ALL, None, after=after, limit=2):
        read += [card.id for card in page]
        after = page[-1].id
    assert (read, len(read)) == (every, 5)
    first = await world.queries.showing(
        who.team_id, DAY, SystemSign.DOCKER, repository=None, after=None, limit=1
    )
    rest = await world.queries.showing(
        who.team_id, DAY, SystemSign.DOCKER, repository=None, after=first[0].id, limit=5
    )
    assert sorted(card.issue for card in (*first, *rest)) == [1, 7]


def _next_day(at: datetime) -> datetime:
    return at + timedelta(days=1)


async def assert_the_system_report_matches_a_count_by_hand(world: World) -> None:
    """On the day: two whole jobs, one cancelled, one quiet, one open, and the merge of a
    job that did everything else two days before."""
    who = await _counted(world)
    report = await world.queries.system(who.team_id, DAY, None)
    none, both = SignCount(0, 0, None), SignCount(2, 2, 2)
    assert report.signs == {
        SystemSign.DOCKER: SignCount(2, 2, None),
        **dict.fromkeys(
            ("git", "code-host", "browser", "claude", "lock", "tracker", "job_limit"), none
        ),
        SystemSign.INSTALL_FAILED: SignCount(0, 0, 4),
        SystemSign.OUT_OF_MEMORY: SignCount(0, 0, 2),
        # Eleven runs, two of which told all.
        SystemSign.MAX_TURNS: SignCount(1, 1, 11),
        SystemSign.MAX_BUDGET: SignCount(1, 1, 11),
        SystemSign.TIME_LIMIT: SignCount(0, 0, 2),
        **dict.fromkeys(("rate_limit", "overloaded", "server_error", "other_refusal"), both),
    }
    assert report.repeated == BusyCalls(2, 4, 6, 8)
    # 30 seconds twice and 31 twice.
    assert report.median_install_seconds == 30.5
    assert report.queue == [
        Queued(Stage.INTAKE, Status.ACTIVE, 1, START),
        Queued(Stage.VERIFY, Status.NEEDS_HUMAN, 1, _next_day(START)),
    ]
    stages = {load.stage: load for load in report.stages}
    # Two minutes twice, and nothing twice.
    assert (stages[Stage.INTAKE].jobs, stages[Stage.INTAKE].active.median) == (4, 60)
    # Nothing, 40 minutes twice, and two days.
    waited = stages[Stage.MERGE].waiting
    assert (waited.median, round(waited.p90, 3)) == (2_400, 121_680)
    assert report.repositories == ["acme/shop"]
    stranger = await world.member()
    empty = await world.queries.system(stranger.team_id, DAY, None)
    assert (empty.stages, empty.queue, empty.repeated, empty.repositories) == ([], [], None, [])


async def assert_every_sign_leads_to_its_jobs(world: World) -> None:
    who = await _counted(world)
    await world.store.append(who, _two_projects())
    limited = JobScript(START, repository="acme/pay", issue=9)
    await world.store.append(
        who, [limited.move(TransitionName.LIMIT_REACHED, Stage.BUILD, Status.NEEDS_HUMAN)]
    )
    empty = Window(DAY.first - timedelta(days=30), DAY.first - timedelta(days=30))
    for repository in (None, "acme/pay"):
        report = await world.queries.system(who.team_id, DAY, repository)
        assert report.signs[SystemSign.JOB_LIMIT].jobs == 1
        for sign, count in report.signs.items():
            for window, jobs in ((DAY, count.jobs), (empty, 0)):
                cards = await world.queries.showing(
                    who.team_id, window, sign, repository=repository, after=None, limit=100
                )
                assert len(cards) == jobs, (sign, repository)
                assert repository is None or {card.repository for card in cards} <= {repository}


async def assert_another_teams_reports_stay_apart(world: World) -> None:
    await _counted(world)
    stranger = await world.member()
    assert await _behind(world, stranger, ALL) == []
    for sign in SystemSign:
        shown = await world.queries.showing(
            stranger.team_id, DAY, sign, repository="acme/shop", after=None, limit=10
        )
        assert shown == []


async def assert_the_period_before_ends_where_this_one_begins(world: World) -> None:
    who = await world.member()
    for days_ago in (0, 1, 2, 3, 4):
        await world.store.append(
            who, whole_job(START - timedelta(days=days_ago), issue=days_ago + 1)
        )
    two_days = Window(DAY.first - timedelta(days=1), DAY.last)
    report = await world.queries.evaluation(who.team_id, two_days, ALL)
    assert (report.jobs.merged, report.before.merged) == (2, 2)


def _everything_goes_wrong() -> list[FactoryEvent]:
    """A cancelled job that shows every sign the other jobs never do."""
    job, name, person = JobScript(START, issue=8), TransitionName, Actor.HUMAN
    stuck = Status.NEEDS_HUMAN
    full = BoxUse(install_ms=5, installed=False, peak_mb=9, cpu_ms=9, out_of_memory=True)
    slow = measured(job.ran(AgentName.BUILDER, OPUS, "1"))
    return [
        job.move(name.INTAKE_NEEDS_INFO, Stage.INTAKE, stuck),
        job.move(name.RESUME, Stage.INTAKE, actor=person),
        job.move(name.INTAKE_ACCEPTED, Stage.SPEC),
        job.move(name.SPEC_WRITTEN, Stage.SPEC_APPROVAL, Status.WAITING_HUMAN),
        job.move(name.SPEC_APPROVED, Stage.TESTS, actor=person),
        job.move(name.TESTS_WRITTEN, Stage.BUILD),
        job.move(name.BUILD_DISPUTED, Stage.TESTS),
        job.move(name.TESTS_WRITTEN, Stage.BUILD),
        replace(slow, outcome=RunOutcome.TIME_LIMIT, is_error=True, box=full),
        job.move(name.BUILD_DONE, Stage.GATE),
        job.move(name.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW),
        job.move(name.REVIEW_TESTS_WEAK, Stage.TESTS),
        job.move(name.LIMIT_REACHED, Stage.TESTS, stuck),
        job.move(name.CANCEL, Stage.TESTS, Status.REJECTED, actor=person),
    ]


async def assert_every_sign_can_show(world: World) -> None:
    who = await world.member()
    await world.store.append(who, _everything_goes_wrong())
    shares = (await world.queries.evaluation(who.team_id, DAY, ALL)).jobs.shares
    shown = {
        *(Measure.NEEDS_INFO, Measure.TESTS_DISPUTED, Measure.TESTS_WEAK, Measure.JOB_LIMIT),
        *(Measure.INSTALL_FAILED, Measure.OUT_OF_MEMORY, Measure.RUN_FAILED, Measure.STOPPED),
        *(Measure.SPEC_FIRST, Measure.CHECKS_FIRST),
    }
    # Never merged; no document, checks or findings were told of.
    unknown = {
        *(Measure.UNTOUCHED, Measure.ESCAPED, Measure.ANSWER_REFUSED),
        *(Measure.CHECKS_FAILED, Measure.FINDINGS_REFUTED),
    }
    assert {measure for measure, share in shares.items() if share == Share(1, 1)} == shown
    assert {measure for measure, share in shares.items() if share == Share(0, 0)} == unknown
    signs = (await world.queries.system(who.team_id, DAY, None)).signs
    for sign in (SystemSign.INSTALL_FAILED, SystemSign.OUT_OF_MEMORY, SystemSign.TIME_LIMIT):
        assert signs[sign] == SignCount(1, 1, 1), sign
    assert signs[SystemSign.JOB_LIMIT] == SignCount(1, 1, None)


async def assert_a_job_ends_once(world: World) -> None:
    """A spine never does this; whoever does is still counted once, by the first ending."""
    who, job, name = await world.member(), JobScript(START - timedelta(days=1)), TransitionName
    merged = job.move(name.MERGE_DONE, Stage.VERIFY, actor=Actor.HUMAN)
    rejected = job.wait(24 * 60).move(name.CANCEL, Stage.VERIFY, Status.REJECTED)
    await world.store.append(who, [merged, rejected])
    two_days = Window(DAY.first - timedelta(days=1), DAY.last)
    counts = [
        (report.jobs.merged, report.jobs.rejected, report.before.merged)
        for window, where in (
            (two_days, ALL),
            (two_days, EvaluationFilter(ending=Ending.MERGED)),
            (two_days, EvaluationFilter(ending=Ending.REJECTED)),
            (DAY, ALL),
        )
        if (report := await world.queries.evaluation(who.team_id, window, where))
    ]
    assert counts == [(1, 0, 0), (1, 0, 0), (0, 0, 0), (0, 0, 1)]


CONTRACT: tuple[Callable[[World], Awaitable[None]], ...] = (
    assert_the_evaluation_matches_a_count_by_hand,
    assert_every_help_of_a_person_counts,
    assert_filters_choose_jobs_and_runs,
    assert_every_number_leads_to_its_jobs,
    assert_the_lists_are_paged,
    assert_the_system_report_matches_a_count_by_hand,
    assert_every_sign_leads_to_its_jobs,
    assert_another_teams_reports_stay_apart,
    assert_the_period_before_ends_where_this_one_begins,
    assert_every_sign_can_show,
    assert_a_job_ends_once,
)
