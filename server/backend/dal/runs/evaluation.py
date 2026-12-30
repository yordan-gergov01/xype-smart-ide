"""The evaluation report in SQL (`common_lib.evaluation` says what each number means).

Every query starts from the jobs of one team that ended in the window, and takes all that
happened to them, whenever it did."""

import uuid
from dataclasses import fields
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    CTE,
    ColumnElement,
    ColumnExpressionArgument,
    Integer,
    func,
    literal_column,
    or_,
    select,
)
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession

from backend.dal.runs.reports import within
from common_lib.evaluation import (
    FIRST_TIME,
    HELPED,
    USED_UP,
    AgentWork,
    ChecksCount,
    Evaluation,
    Findings,
    JobResults,
    LensWork,
    MergedWork,
    Share,
)
from common_lib.factory import (
    AgentName,
    ChecksOutcome,
    Lens,
    RunOutcome,
    Stage,
    Status,
    TransitionName,
    Verdict,
)
from common_lib.models import (
    AgentRun,
    AnswerChecked,
    ChecksRun,
    FindingsSettled,
    JobEvent,
    ReviewVerdict,
    StageTransition,
)
from common_lib.runs import Window

_ZERO: ColumnElement[int] = literal_column("0", Integer)
_VERIFIED = (TransitionName.VERIFY_PASSED, TransitionName.VERIFY_FAILED)


def _count(*where: ColumnExpressionArgument[bool]) -> ColumnElement[int]:
    return func.count().filter(*where) if where else func.count()


def _median(value: Any) -> ColumnElement[Any]:
    # reason: Any - SQL numeric expressions of several types
    return func.percentile_cont(0.5).within_group(value)


def _ended(team_id: uuid.UUID, window: Window) -> CTE:
    """Each job merged or rejected in the window, once."""
    merged = StageTransition.name == TransitionName.MERGE_DONE
    return (
        select(JobEvent.job_id, merged.label("merged"))
        .ext(distinct_on(JobEvent.job_id))
        .join(StageTransition, StageTransition.position == JobEvent.position)
        .where(
            JobEvent.team_id == team_id,
            within(JobEvent.at, window),
            or_(merged, StageTransition.to_status == Status.REJECTED),
        )
        .order_by(JobEvent.job_id, JobEvent.seq)
        .cte("ended")
    )


async def _first_time(session: AsyncSession, ended: CTE) -> dict[Stage, Share]:
    firsts = (
        select(StageTransition.from_stage, StageTransition.name)
        .ext(distinct_on(JobEvent.job_id, StageTransition.from_stage))
        .join(JobEvent, JobEvent.position == StageTransition.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .where(StageTransition.from_stage.in_(FIRST_TIME))
        .order_by(JobEvent.job_id, StageTransition.from_stage, JobEvent.seq)
        .subquery()
    )
    query = select(
        firsts.c.from_stage, _count(firsts.c.name.in_(FIRST_TIME.values())), _count()
    ).group_by(firsts.c.from_stage)
    found = {Stage(stage): Share(hits, of) for stage, hits, of in await session.execute(query)}
    return {stage: found.get(stage, Share(0, 0)) for stage in FIRST_TIME}


async def _job_results(session: AsyncSession, ended: CTE) -> JobResults:
    name = StageTransition.name
    per_job = (
        select(
            ended.c.merged,
            _count(name == TransitionName.BUILD_DONE).label("builds"),
            func.bool_or(StageTransition.to_status == Status.NEEDS_HUMAN).label("stopped"),
            func.bool_or(name.in_(HELPED)).label("helped"),
            func.bool_or(name.in_(_VERIFIED)).label("verified"),
            func.bool_or(name == TransitionName.VERIFY_FAILED).label("escaped"),
        )
        .join(JobEvent, JobEvent.job_id == ended.c.job_id)
        .join(StageTransition, StageTransition.position == JobEvent.position)
        .group_by(ended.c.job_id, ended.c.merged)
        .subquery()
    )
    job = per_job.c
    query = select(
        _count(),
        _count(job.merged),
        _count(job.merged, ~job.helped),
        _count(job.stopped),
        _count(job.builds > 0),
        _count(job.builds > 1),
        func.coalesce(func.sum(job.builds - 1).filter(job.builds > 0), _ZERO),
        _count(job.merged, job.verified),
        _count(job.merged, job.escaped),
    )
    row = (await session.execute(query)).one()
    jobs, merged, alone, stopped, built, rebuilt, extra, verified, escaped = row
    return JobResults(
        merged=merged,
        rejected=jobs - merged,
        first_time=await _first_time(session, ended),
        untouched=Share(alone, merged),
        stopped=Share(stopped, jobs),
        rebuilt=Share(rebuilt, built),
        extra_builds=int(extra),
        escaped=Share(escaped, verified),
    )


async def _work(session: AsyncSession, ended: CTE) -> tuple[MergedWork | None, Decimal | None]:
    per_job = (
        select(
            ended.c.merged,
            func.sum(AgentRun.turns).label("turns"),
            func.sum(AgentRun.duration_ms).label("ms"),
            func.sum(AgentRun.estimated_cost_usd).label("cost"),
        )
        .join(JobEvent, JobEvent.job_id == ended.c.job_id)
        .join(AgentRun, AgentRun.position == JobEvent.position)
        .group_by(ended.c.job_id, ended.c.merged)
        .subquery()
    )
    job = per_job.c
    query = select(
        _count(job.merged),
        *(_median(value).filter(job.merged) for value in (job.turns, job.ms, job.cost)),
        func.sum(job.cost).filter(~job.merged),
    )
    jobs, turns, ms, cost, rejected = (await session.execute(query)).one()
    work = None if jobs == 0 else MergedWork(jobs, float(turns), float(ms) / 1000, float(cost))
    return work, rejected


async def _checks(session: AsyncSession, ended: CTE) -> ChecksCount:
    query = (
        select(ChecksRun.outcome, _count())
        .join(JobEvent, JobEvent.position == ChecksRun.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .group_by(ChecksRun.outcome)
    )
    found = {ChecksOutcome(outcome): count for outcome, count in await session.execute(query)}
    return ChecksCount(**{str(outcome): count for outcome, count in found.items()})


async def _agents(session: AsyncSession, ended: CTE) -> list[AgentWork]:
    answers = (
        select(AnswerChecked.agent, _count(AnswerChecked.accepted), _count())
        .join(JobEvent, JobEvent.position == AnswerChecked.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .group_by(AnswerChecked.agent)
    )
    accepted = {agent: Share(hits, of) for agent, hits, of in await session.execute(answers)}
    # A spine that counts tools also tells of a run without a result.
    told = AgentRun.tool_read.is_not(None)
    runs = (
        select(
            AgentRun.agent,
            _count(),
            _count(AgentRun.is_error),
            _count(AgentRun.outcome.in_(USED_UP)),
            _count(told, AgentRun.outcome == RunOutcome.NO_PROGRESS),
            _count(told),
            _median(AgentRun.turns),
            _median(AgentRun.duration_ms),
            func.sum(AgentRun.estimated_cost_usd),
        )
        .join(JobEvent, JobEvent.position == AgentRun.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .group_by(AgentRun.agent)
    )
    work = [
        AgentWork(
            agent=AgentName(agent),
            runs=count,
            failed=failed,
            used_up=used_up,
            no_progress=Share(stuck, counted),
            accepted=accepted.get(agent, Share(0, 0)),
            median_turns=float(turns),
            median_seconds=float(ms) / 1000,
            estimated_cost_usd=cost,
        )
        for agent, count, failed, used_up, stuck, counted, turns, ms, cost in (
            await session.execute(runs)
        )
    ]
    return sorted(work, key=lambda entry: list(AgentName).index(entry.agent))


async def _lenses(session: AsyncSession, ended: CTE) -> list[LensWork]:
    verdicts = (
        select(ReviewVerdict.lens, _count(ReviewVerdict.verdict == Verdict.CHANGES), _count())
        .join(JobEvent, JobEvent.position == ReviewVerdict.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .group_by(ReviewVerdict.lens)
    )
    changes = {Lens(lens): Share(hits, of) for lens, hits, of in await session.execute(verdicts)}
    kinds = [field.name for field in fields(Findings) if field.name != "reviews"]
    settled = (
        select(
            FindingsSettled.lens,
            _count(),
            *(func.sum(getattr(FindingsSettled, kind)) for kind in kinds),
        )
        .join(JobEvent, JobEvent.position == FindingsSettled.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .group_by(FindingsSettled.lens)
    )
    findings = {Lens(lens): Findings(*counts) for lens, *counts in await session.execute(settled)}
    return [
        LensWork(lens, changes.get(lens, Share(0, 0)), findings.get(lens))
        for lens in Lens
        if lens in changes or lens in findings
    ]


async def evaluation(session: AsyncSession, team_id: uuid.UUID, window: Window) -> Evaluation:
    # One view of the data for every query: a job that ends in between is in all or in none.
    await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
    ended = _ended(team_id, window)
    merged_work, rejected_cost = await _work(session, ended)
    return Evaluation(
        jobs=await _job_results(session, ended),
        merged_work=merged_work,
        rejected_cost_usd=rejected_cost,
        checks=await _checks(session, ended),
        agents=await _agents(session, ended),
        lenses=await _lenses(session, ended),
    )
