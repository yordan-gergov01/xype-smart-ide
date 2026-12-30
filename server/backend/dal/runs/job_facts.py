"""One row per ended job with what is known of it: the source of every number about jobs and
of the lists behind them. A measure is a boolean column; null means not known."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, time
from typing import Any

from sqlalchemy import (
    CTE,
    ColumnElement,
    ColumnExpressionArgument,
    Subquery,
    and_,
    case,
    exists,
    func,
    or_,
    select,
    true,
)
from sqlalchemy.dialects.postgresql import aggregate_order_by, distinct_on

from common_lib.evaluation import (
    FIRST_TIME,
    HELPED,
    USED_UP,
    Ending,
    EvaluationFilter,
    Measure,
)
from common_lib.factory import ChecksOutcome, RunOutcome, Stage, Status, TransitionName
from common_lib.models import (
    AgentRun,
    AnswerChecked,
    BoxUse,
    ChecksRun,
    FindingsSettled,
    Job,
    JobEvent,
    Project,
    StageTransition,
    TroubleRecorded,
)
from common_lib.runs import Window

_VERIFIED = (TransitionName.VERIFY_PASSED, TransitionName.VERIFY_FAILED)
_BUILT = (TransitionName.BUILD_DONE, TransitionName.BUILD_DISPUTED)
_NOT_PASSED = (ChecksOutcome.FAILED, ChecksOutcome.TIMED_OUT)
# A spine that counts tools also tells of troubles and of runs without a result.
TOLD = AgentRun.tool_read.is_not(None)

type _Any = ColumnElement[Any]  # reason: Any - SQL expressions of several types


def run_fits(where: EvaluationFilter) -> ColumnElement[bool]:
    """Whether an agent run is one the filter asks for."""
    asked = ((AgentRun.agent, where.agent), (AgentRun.model, where.model))
    conditions = [column == value for column, value in asked if value is not None]
    if where.stage is not None:
        conditions.append(AgentRun.stage == where.stage)
    return and_(true(), *conditions)


def _has_run(where: EvaluationFilter, job_id: _Any) -> ColumnElement[bool]:
    if (where.agent, where.model, where.stage) == (None, None, None):
        return true()
    return exists(
        select(AgentRun.position)
        .join(JobEvent, JobEvent.position == AgentRun.position)
        .where(JobEvent.job_id == job_id, run_fits(where))
    )


def ended_jobs(team_id: uuid.UUID, window: Window, where: EvaluationFilter) -> CTE:
    """Each job merged or rejected from the days before the window to its end, once, by its
    first ending; `current` says whether that was within the window."""
    merged = StageTransition.name == TransitionName.MERGE_DONE
    first, start, end = (
        datetime.combine(day, time.min, UTC)
        for day in (window.before.first, window.first, window.end)
    )
    endings = (
        select(JobEvent.job_id, merged.label("merged"), JobEvent.at.label("ended_at"))
        .ext(distinct_on(JobEvent.job_id))
        .join(StageTransition, StageTransition.position == JobEvent.position)
        .where(
            JobEvent.team_id == team_id,
            JobEvent.at >= first,
            JobEvent.at < end,
            or_(merged, StageTransition.to_status == Status.REJECTED),
        )
        .order_by(JobEvent.job_id, JobEvent.seq)
        .subquery()
    )
    ending = endings.c
    query = select(*ending, (ending.ended_at >= start).label("current")).where(
        _has_run(where, ending.job_id)
    )
    if where.ending is not None:
        query = query.where(ending.merged.is_(where.ending is Ending.MERGED))
    if where.repository is not None:
        query = (
            query.join(Job, Job.id == ending.job_id)
            .join(Project, Project.id == Job.project_id)
            .where(Project.repository == where.repository)
        )
    return query.cte("ended")


def _per_job(ended: CTE, table: Any, *columns: _Any) -> Subquery:
    # reason: Any - any of the ledger's detail tables
    return (
        select(JobEvent.job_id, *columns)
        .join(ended, ended.c.job_id == JobEvent.job_id)
        .join(table, table.position == JobEvent.position)
        .group_by(JobEvent.job_id)
        .subquery()
    )


def _any(condition: ColumnExpressionArgument[bool]) -> ColumnElement[bool]:
    return func.bool_or(condition)


def _steps(ended: CTE) -> Subquery:
    name = StageTransition.name

    def first(stage: Stage) -> _Any:
        names = func.array_agg(aggregate_order_by(name, JobEvent.seq))
        return names.filter(StageTransition.from_stage == stage)[1]

    def has(*names: TransitionName) -> ColumnElement[bool]:
        return _any(name.in_(names))

    return _per_job(
        ended,
        StageTransition,
        *(first(stage).label(f"first_{stage.name.lower()}") for stage in FIRST_TIME),
        func.count().filter(name == TransitionName.BUILD_DONE).label("builds"),
        _any(StageTransition.to_status == Status.NEEDS_HUMAN).label("stopped"),
        has(*HELPED).label("helped"),
        has(*_VERIFIED).label("verified"),
        has(TransitionName.VERIFY_FAILED).label("escaped"),
        has(*_BUILT).label("built"),
        has(TransitionName.INTAKE_NEEDS_INFO).label("needs_info"),
        has(TransitionName.SPEC_CHANGES_REQUESTED).label("spec_returned"),
        has(TransitionName.BUILD_DISPUTED).label("disputed"),
        has(TransitionName.REVIEW_TESTS_WEAK).label("weak"),
        has(TransitionName.LIMIT_REACHED).label("job_limit"),
    )


def _runs(ended: CTE) -> Subquery:
    return _per_job(
        ended,
        AgentRun,
        _any(AgentRun.is_error).label("failed"),
        _any(AgentRun.outcome.in_(USED_UP)).label("used_up"),
        _any(AgentRun.outcome == RunOutcome.NO_PROGRESS).filter(TOLD).label("no_progress"),
        _any(TOLD).label("told"),
        func.sum(AgentRun.turns).label("turns"),
        func.sum(AgentRun.duration_ms).label("ms"),
        func.sum(AgentRun.estimated_cost_usd).label("cost"),
    )


@dataclass(frozen=True, slots=True)
class _Sources:
    """What is known per job, by where it was recorded."""

    steps: Subquery
    runs: Subquery
    boxes: Subquery
    answers: Subquery
    checks: Subquery
    findings: Subquery
    troubles: Subquery

    @classmethod
    def of(cls, ended: CTE) -> "_Sources":
        no_memory = BoxUse.out_of_memory
        refused, refuted = ~AnswerChecked.accepted, FindingsSettled.refuted > 0
        return cls(
            steps=_steps(ended),
            runs=_runs(ended),
            boxes=_per_job(
                ended,
                BoxUse,
                _any(~BoxUse.installed).label("install_failed"),
                _any(no_memory.is_(true())).filter(no_memory.is_not(None)).label("out_of_memory"),
            ),
            answers=_per_job(ended, AnswerChecked, _any(refused).label("refused")),
            checks=_per_job(
                ended, ChecksRun, _any(ChecksRun.outcome.in_(_NOT_PASSED)).label("failed")
            ),
            findings=_per_job(ended, FindingsSettled, _any(refuted).label("refuted")),
            troubles=_per_job(ended, TroubleRecorded, func.count().label("count")),
        )

    @property
    def optional(self) -> tuple[Subquery, ...]:
        """Every ended job has steps; the rest may be missing."""
        return (self.runs, self.boxes, self.answers, self.checks, self.findings, self.troubles)


def _measures(merged: _Any, sources: _Sources) -> dict[Measure, _Any]:
    step, run, boxes = sources.steps.c, sources.runs.c, sources.boxes.c
    troubles = sources.troubles.c.count

    def when(known: _Any, value: _Any) -> _Any:
        return case((known, value))

    return {
        **{
            measure: step[f"first_{stage.name.lower()}"] == FIRST_TIME[stage]
            for measure, stage in FIRST_MEASURES.items()
        },
        Measure.REBUILT: when(step.builds > 0, step.builds > 1),
        Measure.STOPPED: step.stopped,
        Measure.UNTOUCHED: when(merged, ~step.helped),
        Measure.ESCAPED: when(and_(merged, step.verified), step.escaped),
        Measure.RUN_FAILED: run.failed,
        Measure.NO_PROGRESS: run.no_progress,
        Measure.USED_UP: run.used_up,
        Measure.ANSWER_REFUSED: sources.answers.c.refused,
        Measure.NEEDS_INFO: step.needs_info,
        Measure.SPEC_RETURNED: when(step.first_spec_approval.is_not(None), step.spec_returned),
        Measure.TESTS_DISPUTED: when(step.built, step.disputed),
        Measure.TESTS_WEAK: when(step.first_review.is_not(None), step.weak),
        Measure.TROUBLE: when(or_(troubles > 0, run.told), troubles.is_not(None)),
        Measure.INSTALL_FAILED: boxes.install_failed,
        Measure.OUT_OF_MEMORY: boxes.out_of_memory,
        Measure.JOB_LIMIT: step.job_limit,
        Measure.CHECKS_FAILED: sources.checks.c.failed,
        Measure.FINDINGS_REFUTED: sources.findings.c.refuted,
    }


def job_facts(ended: CTE) -> CTE:
    sources = _Sources.of(ended)
    steps, runs = sources.steps, sources.runs
    measures = _measures(ended.c.merged, sources)
    query = select(
        *ended.c,
        steps.c.builds,
        *(runs.c.turns, runs.c.ms, runs.c.cost),
        *(measures[measure].label(measure.value) for measure in Measure),
    ).join(steps, steps.c.job_id == ended.c.job_id)
    for told in sources.optional:
        query = query.outerjoin(told, told.c.job_id == ended.c.job_id)
    return query.cte("facts")


FIRST_MEASURES = {
    Measure.SPEC_FIRST: Stage.SPEC_APPROVAL,
    Measure.CHECKS_FIRST: Stage.GATE,
    Measure.REVIEW_FIRST: Stage.REVIEW,
}
