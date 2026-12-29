"""The dashboard's aggregates: spending and cycle time. Days are UTC days."""

import uuid
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    ColumnElement,
    Date,
    Integer,
    Subquery,
    case,
    cast,
    func,
    literal_column,
    select,
    tuple_,
)
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from common_lib.factory import HUMAN_STATUSES, Stage, TransitionName
from common_lib.models import AgentRun, Job, JobEvent, StageTransition
from common_lib.runs import CycleTime, Spend, Spending, Spread, StageTime, Window
from common_lib.tuning import TOP_MODELS

_ZERO: ColumnElement[int] = literal_column("0", Integer)


def _within(column: InstrumentedAttribute[Any], window: Window) -> ColumnElement[bool]:
    # reason: Any - a nullable and a non-nullable timestamp column
    start, end = (datetime.combine(day, time.min, UTC) for day in (window.first, window.end))
    return (column >= start) & (column < end)


async def spending(session: AsyncSession, team_id: uuid.UUID, window: Window) -> Spending:
    runs = (
        select(
            cast(func.timezone(literal_column("'UTC'"), JobEvent.at), Date).label("day"),
            AgentRun.stage,
            AgentRun.model,
            AgentRun.estimated_cost_usd.label("cost"),
        )
        .join(JobEvent, JobEvent.position == AgentRun.position)
        .where(JobEvent.team_id == team_id, _within(JobEvent.at, window))
        .cte("runs")
    )
    top = (
        select(runs.c.model)
        .group_by(runs.c.model)
        .order_by(func.sum(runs.c.cost).desc(), runs.c.model.collate("C"))
        .limit(TOP_MODELS)
        .scalar_subquery()
    )
    named = select(
        runs.c.day,
        runs.c.stage,
        case((runs.c.model.in_(top), runs.c.model), else_=literal_column("'other'")).label("model"),
        runs.c.cost,
    ).subquery()
    day, stage, model, cost = named.c
    # One scan, grouped three ways; the row with no key is the total.
    query = select(
        day, stage, model, func.count(cost), func.coalesce(func.sum(cost), _ZERO)
    ).group_by(func.grouping_sets(tuple_(day), tuple_(stage), tuple_(model), tuple_()))
    total = Spend(0, Decimal(0))
    by_day: dict[date, Spend] = {}
    by_stage: dict[Stage, Spend] = {}
    by_model: dict[str, Spend] = {}
    for row_day, row_stage, row_model, count, spent in await session.execute(query):
        spend = Spend(count, Decimal(spent))
        if row_day is not None:
            by_day[row_day] = spend
        elif row_stage is not None:
            by_stage[Stage(row_stage)] = spend
        elif row_model is not None:
            by_model[row_model] = spend
        else:
            total = spend
    return Spending(total=total, by_model=by_model, by_stage=by_stage, by_day=by_day)


def _spread(seconds: ColumnElement[Any]) -> tuple[ColumnElement[Any], ColumnElement[Any]]:
    # reason: Any - SQL numeric expressions of several types
    return (
        func.percentile_cont(0.5).within_group(seconds),
        func.percentile_cont(0.9).within_group(seconds),
    )


def _merges(team_id: uuid.UUID, window: Window) -> Subquery:
    """The merge of every job merged in the window, wherever the job is now: its cycle ends
    here, not when `verify` does. A spine reports one merge a job; the hub cannot check it."""
    return (
        select(JobEvent.job_id, JobEvent.seq, JobEvent.at)
        .ext(distinct_on(JobEvent.job_id))
        .join(StageTransition, StageTransition.position == JobEvent.position)
        .where(
            JobEvent.team_id == team_id,
            _within(JobEvent.at, window),
            StageTransition.name == TransitionName.MERGE_DONE,
        )
        .order_by(JobEvent.job_id, JobEvent.seq)
        .subquery()
    )


def _stage_times(merges: Subquery) -> Subquery:
    """Seconds worked and waited per merged job and stage, up to the merge."""
    seconds = StageTransition.duration_ms / literal_column("1000.0")
    waits = StageTransition.from_status.in_(HUMAN_STATUSES)
    return (
        select(
            JobEvent.job_id,
            StageTransition.from_stage.label("stage"),
            func.coalesce(func.sum(seconds).filter(~waits), _ZERO).label("working"),
            func.coalesce(func.sum(seconds).filter(waits), _ZERO).label("waiting"),
        )
        .join(StageTransition, StageTransition.position == JobEvent.position)
        .join(merges, (merges.c.job_id == JobEvent.job_id) & (JobEvent.seq <= merges.c.seq))
        .group_by(JobEvent.job_id, StageTransition.from_stage)
        .subquery()
    )


async def cycle_time(session: AsyncSession, team_id: uuid.UUID, window: Window) -> CycleTime:
    merges = _merges(team_id, window)
    times = _stage_times(merges)
    waited = select(times.c.job_id, func.sum(times.c.waiting).label("waiting")).group_by(
        times.c.job_id
    )
    waits = waited.subquery()
    total = func.extract("epoch", merges.c.at - Job.created_at)
    overall = (
        select(
            func.count(),
            *_spread(total),
            *_spread(func.coalesce(waits.c.waiting, _ZERO)),
        )
        .select_from(merges)
        .join(Job, Job.id == merges.c.job_id)
        .outerjoin(waits, waits.c.job_id == Job.id)
    )
    jobs, *spreads = (await session.execute(overall)).one()
    if jobs == 0:
        return CycleTime(jobs=0, total=None, waiting=None, stages=())
    per_stage = select(
        times.c.stage, func.count(), *_spread(times.c.working), *_spread(times.c.waiting)
    ).group_by(times.c.stage)
    stages = [
        StageTime(
            Stage(stage), count, Spread(float(w50), float(w90)), Spread(float(h50), float(h90))
        )
        for stage, count, w50, w90, h50, h90 in (await session.execute(per_stage))
    ]
    t50, t90, w50, w90 = (float(value) for value in spreads)
    return CycleTime(
        jobs=jobs,
        total=Spread(t50, t90),
        waiting=Spread(w50, w90),
        stages=sorted(stages, key=lambda entry: list(Stage).index(entry.stage)),
    )
