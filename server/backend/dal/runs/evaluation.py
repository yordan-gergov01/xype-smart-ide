"""The evaluation report in SQL (`common_lib.evaluation` says what each number means), over
the jobs that ended in a window, with all that happened to them, whenever it did."""

import uuid
from collections.abc import Sequence
from dataclasses import fields
from typing import Any

from sqlalchemy import (
    CTE,
    ColumnElement,
    ColumnExpressionArgument,
    Date,
    case,
    cast,
    func,
    literal_column,
    select,
)
from sqlalchemy.ext.asyncio import AsyncSession

from backend.dal.runs.job_facts import TOLD, ended_jobs, job_facts, run_fits
from common_lib.evaluation import (
    USED_UP,
    AgentVersion,
    AgentWork,
    ChecksCount,
    Choices,
    Evaluation,
    EvaluationFilter,
    Findings,
    JobResults,
    LensWork,
    Measure,
    MergedWork,
    RunUse,
    Share,
)
from common_lib.factory import (
    AgentName,
    BusyCalls,
    ChecksOutcome,
    Lens,
    RunOutcome,
    Tokens,
    ToolCalls,
    Verdict,
)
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
)
from common_lib.runs import Window
from common_lib.tuning import MAX_CHOICES, MAX_VERSIONS

# Written out: Postgres takes two bound values for two different keys to group by.
_UTC: ColumnElement[str] = literal_column("'UTC'")
_WEEK: ColumnElement[str] = literal_column("'week'")
_NO_RESULTS = JobResults(0, 0, dict.fromkeys(Measure, Share(0, 0)), 0, None, None)

type _Any = ColumnElement[Any]  # reason: Any - SQL expressions of several types


def _count(*where: ColumnExpressionArgument[bool]) -> ColumnElement[int]:
    return func.count().filter(*where) if where else func.count()


def _median(value: ColumnExpressionArgument[Any]) -> Any:
    # reason: Any - SQL numeric expressions of several types
    return func.percentile_cont(0.5).within_group(value)


async def _results(session: AsyncSession, facts: CTE, key: _Any) -> dict[Any, JobResults]:
    # reason: Any - a boolean or a date
    fact = facts.c
    worked = (fact.merged, fact.cost.is_not(None))
    query = select(
        key,
        _count(fact.merged),
        _count(~fact.merged),
        func.coalesce(func.sum(fact.builds - 1).filter(fact.builds > 0), 0),
        func.sum(fact.cost).filter(~fact.merged),
        _count(*worked),
        *(_median(value).filter(*worked) for value in (fact.turns, fact.ms, fact.cost)),
        *(_count(fact[measure.value]) for measure in Measure),
        *(func.count(fact[measure.value]) for measure in Measure),
    ).group_by(key)
    return {row[0]: _result(tuple(row)) for row in await session.execute(query)}


def _result(row: Sequence[Any]) -> JobResults:
    # reason: Any - one column per measure
    _, merged, rejected, extra, lost, jobs, turns, ms, cost, *counts = row
    hits, known = counts[: len(Measure)], counts[len(Measure) :]
    return JobResults(
        merged=merged,
        rejected=rejected,
        shares={m: Share(h, of) for m, h, of in zip(Measure, hits, known, strict=True)},
        extra_builds=int(extra),
        merged_work=MergedWork(jobs, turns, ms / 1000, cost) if jobs else None,
        rejected_cost_usd=lost,
    )


async def _checks(session: AsyncSession, ended: CTE) -> ChecksCount:
    query = (
        select(ChecksRun.outcome, _count())
        .join(JobEvent, JobEvent.position == ChecksRun.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .where(ended.c.current)
        .group_by(ChecksRun.outcome)
    )
    found = {ChecksOutcome(outcome): count for outcome, count in await session.execute(query)}
    return ChecksCount(**{str(outcome): count for outcome, count in found.items()})


# The sums of a group of columns, and the group itself.
_GROUPS = (("tool", ToolCalls), ("busy", BusyCalls), ("tokens", Tokens))


def _use_columns() -> list[_Any]:
    sums = [
        func.sum(getattr(AgentRun, f"{prefix}_{field.name}"))
        for prefix, kind in _GROUPS
        for field in fields(kind)
    ]
    return [
        _count(TOLD),
        func.count(AgentRun.tokens_input),
        func.count(BoxUse.peak_mb),
        func.max(BoxUse.peak_mb),
        func.sum(BoxUse.cpu_ms),
        *sums,
    ]


def _use(values: Sequence[Any]) -> RunUse:
    # reason: Any - counts and sums, null where nobody told
    counted, tokens_told, boxes_told, peak, cpu, *sums = values
    groups: list[Any] = []
    for _, kind in _GROUPS:
        size = len(fields(kind))
        own, sums = sums[:size], sums[size:]
        groups.append(None if None in own else kind(*(int(value) for value in own)))
    tools, busy, tokens = groups
    return RunUse(
        counted=counted,
        tools=tools,
        busy=busy,
        tokens_told=tokens_told,
        tokens=tokens,
        boxes_told=boxes_told,
        peak_mb=peak,
        cpu_seconds=None if cpu is None else float(cpu) / 1000,
    )


async def _accepted(session: AsyncSession, ended: CTE, where: EvaluationFilter) -> dict[str, Share]:
    if where.model is not None:
        # A document does not say which model wrote it.
        return {}
    query = (
        select(AnswerChecked.agent, _count(AnswerChecked.accepted), _count())
        .join(JobEvent, JobEvent.position == AnswerChecked.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .where(ended.c.current)
        .group_by(AnswerChecked.agent)
    )
    if where.stage is not None:
        query = query.where(AnswerChecked.stage == where.stage)
    return {agent: Share(hits, of) for agent, hits, of in await session.execute(query)}


async def _agents(session: AsyncSession, ended: CTE, where: EvaluationFilter) -> list[AgentWork]:
    accepted = await _accepted(session, ended, where)
    query = (
        select(
            AgentRun.agent,
            _count(),
            _count(AgentRun.is_error),
            _count(AgentRun.outcome.in_(USED_UP)),
            _count(TOLD, AgentRun.outcome == RunOutcome.NO_PROGRESS),
            _median(AgentRun.turns),
            _median(AgentRun.duration_ms),
            func.sum(AgentRun.estimated_cost_usd),
            *_use_columns(),
        )
        .join(JobEvent, JobEvent.position == AgentRun.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .outerjoin(BoxUse, BoxUse.position == AgentRun.position)
        .where(ended.c.current, run_fits(where))
        .group_by(AgentRun.agent)
    )
    work = []
    for row in await session.execute(query):
        agent, runs, failed, used_up, stuck, turns, ms, cost, *used = row
        use = _use(used)
        work.append(
            AgentWork(
                agent=AgentName(agent),
                runs=runs,
                failed=failed,
                used_up=used_up,
                no_progress=Share(stuck, use.counted),
                accepted=accepted.get(agent, Share(0, 0)),
                median_turns=turns,
                median_seconds=ms / 1000,
                estimated_cost_usd=cost,
                use=use,
            )
        )
    return sorted(work, key=lambda entry: list(AgentName).index(entry.agent))


async def _versions(
    session: AsyncSession, ended: CTE, where: EvaluationFilter
) -> list[AgentVersion]:
    """The newest first; of one day, by agent, model and instructions."""
    day = cast(func.timezone(_UTC, JobEvent.at), Date)
    names = (AgentRun.agent, AgentRun.model, AgentRun.instructions)
    query = (
        select(
            *names,
            func.min(day),
            func.max(day),
            _count(),
            _count(AgentRun.is_error),
            _median(AgentRun.turns),
            _median(AgentRun.duration_ms),
            _median(AgentRun.estimated_cost_usd),
        )
        .join(JobEvent, JobEvent.position == AgentRun.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .where(ended.c.current, run_fits(where))
        .group_by(*names)
        .order_by(func.max(day).desc(), *(name.collate("C") for name in names))
        .limit(MAX_VERSIONS)
    )
    return [
        AgentVersion(
            agent=AgentName(agent),
            model=model,
            instructions=instructions,
            first=first,
            last=last,
            runs=runs,
            failed=failed,
            median_turns=turns,
            median_seconds=ms / 1000,
            median_cost_usd=cost,
        )
        for agent, model, instructions, first, last, runs, failed, turns, ms, cost in (
            await session.execute(query)
        )
    ]


async def _lenses(session: AsyncSession, ended: CTE) -> list[LensWork]:
    verdicts = (
        select(ReviewVerdict.lens, _count(ReviewVerdict.verdict == Verdict.CHANGES), _count())
        .join(JobEvent, JobEvent.position == ReviewVerdict.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .where(ended.c.current)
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
        .where(ended.c.current)
        .group_by(FindingsSettled.lens)
    )
    findings = {Lens(lens): Findings(*counts) for lens, *counts in await session.execute(settled)}
    return [
        LensWork(lens, changes.get(lens, Share(0, 0)), findings.get(lens))
        for lens in Lens
        if lens in changes or lens in findings
    ]


async def _choices(session: AsyncSession, team_id: uuid.UUID, window: Window) -> Choices:
    ended = ended_jobs(team_id, window, EvaluationFilter())
    repositories = (
        select(Project.repository)
        .join(Job, Job.project_id == Project.id)
        .join(ended, ended.c.job_id == Job.id)
        .where(ended.c.current)
    )
    models = (
        select(AgentRun.model)
        .join(JobEvent, JobEvent.position == AgentRun.position)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .where(ended.c.current)
    )
    found = [
        (
            await session.scalars(
                query.group_by(name).order_by(name.collate("C")).limit(MAX_CHOICES)
            )
        ).all()
        for query, name in ((repositories, Project.repository), (models, AgentRun.model))
    ]
    return Choices(*found)


async def evaluation(
    session: AsyncSession, team_id: uuid.UUID, window: Window, where: EvaluationFilter
) -> Evaluation:
    ended = ended_jobs(team_id, window, where)
    facts = job_facts(ended)
    periods = await _results(session, facts, facts.c.current)
    week = cast(func.date_trunc(_WEEK, func.timezone(_UTC, facts.c.ended_at)), Date)
    # The days before the window have no week.
    weeks = await _results(session, facts, case((facts.c.current, week)))
    return Evaluation(
        jobs=periods.get(True, _NO_RESULTS),
        before=periods.get(False, _NO_RESULTS),
        weeks={day: weeks[day] for day in sorted(day for day in weeks if day is not None)},
        checks=await _checks(session, ended),
        agents=await _agents(session, ended, where),
        versions=await _versions(session, ended, where),
        lenses=await _lenses(session, ended),
        choices=await _choices(session, team_id, window),
    )
