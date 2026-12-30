"""Five jobs that ended on one day and two that did not, with their report counted by hand."""

from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

from common_lib.evaluation import (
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
    Actor,
    AgentName,
    ChecksOutcome,
    FactoryEvent,
    Lens,
    RiskBand,
    RunOutcome,
    Stage,
    Status,
    TransitionName,
    Verdict,
)
from support.runs import SONNET, JobScript, measured, whole_job

_DAY = timedelta(days=1)


def _hard_job(day: datetime) -> list[FactoryEvent]:
    """Began two days before `day` and merged on it. A person sent the spec back and stepped
    in after a builder that repeated itself; the checks failed once; the deployed change
    failed its check a day later."""
    job, name = JobScript(day - 2 * _DAY, issue=2), TransitionName
    waiting, person = Status.WAITING_HUMAN, Actor.HUMAN
    stuck = measured(job.ran(AgentName.BUILDER, SONNET, "3.00"))
    return [
        job.created(),
        job.move(name.INTAKE_ACCEPTED, Stage.SPEC),
        job.move(name.SPEC_WRITTEN, Stage.SPEC_APPROVAL, waiting),
        job.move(name.SPEC_CHANGES_REQUESTED, Stage.SPEC, actor=person),
        job.move(name.SPEC_WRITTEN, Stage.SPEC_APPROVAL, waiting),
        job.move(name.SPEC_APPROVED, Stage.TESTS, actor=person),
        job.move(name.TESTS_WRITTEN, Stage.BUILD),
        replace(
            stuck,
            stage=Stage.BUILD,
            outcome=RunOutcome.NO_PROGRESS,
            is_error=True,
            turns=40,
            duration_ms=600_000,
        ),
        job.move(name.STAGE_FAILED, Stage.BUILD, Status.NEEDS_HUMAN),
        job.move(name.RESUME, Stage.BUILD, actor=person),
        measured(job.ran(AgentName.BUILDER, SONNET, "2.00")),
        job.move(name.BUILD_DONE, Stage.GATE),
        job.checked(ChecksOutcome.FAILED),
        job.move(name.GATE_FAILED, Stage.BUILD),
        # As a spine from before the counting of tools tells it.
        job.ran(AgentName.BUILDER, SONNET, "1.00"),
        job.move(name.BUILD_DONE, Stage.GATE),
        job.checked(ChecksOutcome.PASSED),
        job.move(name.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW),
        # No findings of this one were reported.
        job.verdict(Lens.CODE, Verdict.PASS),
        job.verdict(Lens.TESTS, Verdict.CHANGES),
        job.ran(AgentName.REFUTER, SONNET, "0.50"),
        job.answered(AgentName.REFUTER, accepted=False),
        job.answered(AgentName.REFUTER),
        job.settled(Lens.TESTS, blockers=1, majors=2, minors=1, refuted=3),
        job.move(name.REVIEW_PASSED, Stage.RISK),
        job.move(name.RISK_ASSESSED, Stage.PR, band=RiskBand.LOW),
        job.move(name.PR_OPENED, Stage.MERGE, waiting, pr=53),
        job.wait(2 * 24 * 60).move(name.MERGE_DONE, Stage.VERIFY, actor=person),
        job.wait(24 * 60).move(name.VERIFY_FAILED, Stage.VERIFY, Status.NEEDS_HUMAN),
    ]


def _cancelled_job(day: datetime) -> list[FactoryEvent]:
    job, name = JobScript(day, issue=3), TransitionName
    return [
        job.created(),
        job.move(name.INTAKE_ACCEPTED, Stage.SPEC),
        replace(
            job.ran(AgentName.SPEC_WRITER, SONNET, "0.75"),
            outcome=RunOutcome.MAX_TURNS,
            is_error=True,
            turns=60,
        ),
        replace(
            job.ran(AgentName.SPEC_WRITER, SONNET, "0.25"),
            outcome=RunOutcome.MAX_BUDGET,
            is_error=True,
            turns=80,
        ),
        job.move(name.STAGE_FAILED, Stage.SPEC, Status.NEEDS_HUMAN),
        job.move(name.CANCEL, Stage.SPEC, Status.REJECTED, actor=Actor.HUMAN),
    ]


def _quiet_job(day: datetime) -> list[FactoryEvent]:
    """No run of an agent was reported. The checks first ran out of time, the review first
    asked for changes, and nobody could check the merged change."""
    job, name = JobScript(day, issue=6), TransitionName
    waiting, person = Status.WAITING_HUMAN, Actor.HUMAN
    return [
        job.created(),
        job.move(name.INTAKE_ACCEPTED, Stage.SPEC),
        job.move(name.SPEC_WRITTEN, Stage.SPEC_APPROVAL, waiting),
        job.move(name.SPEC_APPROVED, Stage.TESTS, actor=person),
        job.move(name.TESTS_WRITTEN, Stage.BUILD),
        job.move(name.BUILD_DONE, Stage.GATE),
        job.checked(ChecksOutcome.TIMED_OUT),
        job.move(name.STAGE_FAILED, Stage.GATE, Status.NEEDS_HUMAN),
        job.move(name.RESUME, Stage.GATE, actor=person),
        job.checked(ChecksOutcome.STOPPED),
        job.checked(ChecksOutcome.PASSED),
        job.move(name.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW),
        job.verdict(Lens.CODE, Verdict.CHANGES),
        job.settled(Lens.CODE, majors=1),
        job.move(name.REVIEW_CHANGES, Stage.BUILD),
        job.move(name.BUILD_DONE, Stage.GATE),
        job.checked(ChecksOutcome.PASSED),
        job.move(name.GATE_PASSED, Stage.REVIEW, band=RiskBand.LOW),
        job.move(name.REVIEW_PASSED, Stage.RISK),
        job.move(name.RISK_ASSESSED, Stage.PR, band=RiskBand.LOW),
        job.move(name.PR_OPENED, Stage.MERGE, waiting, pr=54),
        job.move(name.MERGE_DONE, Stage.VERIFY, actor=person),
        job.move(name.VERIFY_SKIPPED, Stage.VERIFY, Status.DONE),
    ]


def evaluated_jobs(day: datetime) -> Sequence[FactoryEvent]:
    unfinished = JobScript(day, issue=4)
    return [
        *whole_job(day, issue=1),
        *_hard_job(day),
        *_cancelled_job(day),
        *_quiet_job(day),
        *whole_job(day, issue=7),
        unfinished.created(),
        unfinished.ran(AgentName.INTAKE, SONNET, "9.00"),
        *whole_job(day - _DAY, issue=5),
    ]


NONE = Share(0, 0)


def _agent(agent: AgentName, runs: int, cost: str, **more: Any) -> AgentWork:
    # reason: Any - the fields of `AgentWork`, of several types
    usual = AgentWork(
        agent=agent,
        runs=runs,
        failed=0,
        used_up=0,
        no_progress=NONE,
        accepted=NONE,
        median_turns=12,
        median_seconds=90,
        estimated_cost_usd=Decimal(cost),
    )
    return replace(usual, **more)


COUNTED_BY_HAND = Evaluation(
    jobs=JobResults(
        merged=4,
        rejected=1,
        first_time={
            Stage.SPEC_APPROVAL: Share(3, 4),
            Stage.GATE: Share(2, 4),
            Stage.REVIEW: Share(3, 4),
        },
        untouched=Share(2, 4),
        stopped=Share(3, 5),
        rebuilt=Share(2, 4),
        extra_builds=2,
        escaped=Share(1, 3),
    ),
    # 48, 48 and 76 turns; 6, 6 and 14.5 minutes; 3.75, 3.75 and 6.50.
    merged_work=MergedWork(jobs=3, turns=48, agent_seconds=360, estimated_cost_usd=3.75),
    rejected_cost_usd=Decimal("1.00"),
    checks=ChecksCount(passed=5, failed=1, timed_out=1, stopped=1),
    agents=[
        _agent(AgentName.INTAKE, 2, "0.50"),
        _agent(AgentName.SPEC_WRITER, 4, "3.00", failed=2, used_up=2, median_turns=36),
        _agent(AgentName.BUILDER, 5, "10.00", failed=1, no_progress=Share(1, 4)),
        _agent(AgentName.REVIEWER_CODE, 2, "1.00", accepted=Share(2, 2)),
        _agent(AgentName.REFUTER, 1, "0.50", accepted=Share(1, 2)),
    ],
    lenses=[
        LensWork(Lens.CODE, Share(1, 4), Findings(3, 0, 1, 4, 0)),
        LensWork(Lens.TESTS, Share(1, 1), Findings(1, 1, 2, 1, 3)),
    ],
)
