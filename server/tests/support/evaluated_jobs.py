"""Five jobs that ended on one day and two that did not, with their report counted by hand."""

from collections.abc import Sequence
from dataclasses import replace
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

from common_lib.evaluation import (
    AgentVersion,
    AgentWork,
    ChecksCount,
    Choices,
    Evaluation,
    Findings,
    JobResults,
    LensWork,
    Measure,
    MergedWork,
    RunUse,
    Share,
)
from common_lib.factory import (
    Actor,
    AgentName,
    BusyCalls,
    ChecksOutcome,
    FactoryEvent,
    Lens,
    RiskBand,
    RunOutcome,
    Stage,
    Status,
    Tokens,
    ToolCalls,
    TransitionName,
    Verdict,
)
from support.runs import OPUS, SONNET, JobScript, measured, whole_job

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
        use=RunUse(),
    )
    return replace(usual, **more)


def _version(agent: AgentName, model: str, runs: int, cost: float, **more: Any) -> AgentVersion:
    # reason: Any - the fields of `AgentVersion`, of several types
    usual = AgentVersion(
        agent=agent,
        model=model,
        instructions=None,
        first=date(2026, 12, 1),
        last=date(2026, 12, 1),
        runs=runs,
        failed=0,
        median_turns=12,
        median_seconds=90,
        median_cost_usd=cost,
    )
    return replace(usual, **more)


_RESULTS = JobResults(
    merged=4,
    rejected=1,
    shares={
        Measure.SPEC_FIRST: Share(3, 4),
        Measure.CHECKS_FIRST: Share(2, 4),
        Measure.REVIEW_FIRST: Share(3, 4),
        Measure.REBUILT: Share(2, 4),
        Measure.STOPPED: Share(3, 5),
        Measure.UNTOUCHED: Share(2, 4),
        Measure.ESCAPED: Share(1, 3),
        # The quiet job told of no run.
        Measure.RUN_FAILED: Share(2, 4),
        Measure.NO_PROGRESS: Share(1, 3),
        Measure.USED_UP: Share(1, 4),
        Measure.ANSWER_REFUSED: Share(1, 3),
        Measure.NEEDS_INFO: Share(0, 5),
        Measure.SPEC_RETURNED: Share(1, 4),
        Measure.TESTS_DISPUTED: Share(0, 4),
        Measure.TESTS_WEAK: Share(0, 4),
        # Both whole jobs had one; the hard one could tell of none.
        Measure.TROUBLE: Share(2, 3),
        Measure.INSTALL_FAILED: Share(0, 3),
        Measure.OUT_OF_MEMORY: Share(0, 3),
        Measure.JOB_LIMIT: Share(0, 5),
        Measure.CHECKS_FAILED: Share(2, 4),
        Measure.FINDINGS_REFUTED: Share(1, 4),
    },
    extra_builds=2,
    # 48, 48 and 76 turns; 6, 6 and 14.5 minutes; 3.75, 3.75 and 6.50.
    merged_work=MergedWork(jobs=3, turns=48, agent_seconds=360, estimated_cost_usd=3.75),
    rejected_cost_usd=Decimal("1.00"),
)
_GOOD = (Measure.SPEC_FIRST, Measure.CHECKS_FIRST, Measure.REVIEW_FIRST, Measure.UNTOUCHED)
# One whole job, merged the day before.
_BEFORE = JobResults(
    merged=1,
    rejected=0,
    shares={m: Share(int(m in (*_GOOD, Measure.TROUBLE)), 1) for m in Measure},
    extra_builds=0,
    merged_work=MergedWork(jobs=1, turns=48, agent_seconds=360, estimated_cost_usd=3.75),
    rejected_cost_usd=None,
)
_DIGEST, _EARLIER = "0123456789ab", date(2026, 11, 29)

COUNTED_BY_HAND = Evaluation(
    jobs=_RESULTS,
    before=_BEFORE,
    # The day is a Tuesday.
    weeks={date(2026, 11, 30): _RESULTS},
    checks=ChecksCount(passed=5, failed=1, timed_out=1, stopped=1),
    agents=[
        _agent(AgentName.INTAKE, 2, "0.50"),
        _agent(AgentName.SPEC_WRITER, 4, "3.00", failed=2, used_up=2, median_turns=36),
        _agent(
            AgentName.BUILDER,
            5,
            "10.00",
            failed=1,
            no_progress=Share(1, 4),
            # Four times what one measured run used; 64 seconds of processor time each.
            use=RunUse(
                counted=4,
                tools=ToolCalls(read=44, grep=48, glob=52, edit=56, write=60, command=64),
                busy=BusyCalls(rate_limit=4, overloaded=8, server_error=12, other=16),
                tokens_told=4,
                tokens=Tokens(4_000, 8_000, 12_000_000_000, 16_000),
                boxes_told=4,
                peak_mb=812,
                cpu_seconds=256,
            ),
        ),
        _agent(AgentName.REVIEWER_CODE, 2, "1.00", accepted=Share(2, 2)),
        _agent(AgentName.REFUTER, 1, "0.50", accepted=Share(1, 2)),
    ],
    versions=[
        _version(AgentName.BUILDER, OPUS, 2, 2.0, instructions=_DIGEST),
        _version(AgentName.INTAKE, "claude-fable-5-2", 2, 0.25),
        _version(AgentName.REVIEWER_CODE, SONNET, 2, 0.5),
        _version(AgentName.SPEC_WRITER, OPUS, 2, 1.0),
        _version(AgentName.SPEC_WRITER, SONNET, 2, 0.5, failed=2, median_turns=70),
        _version(
            AgentName.BUILDER,
            SONNET,
            2,
            2.5,
            instructions=_DIGEST,
            first=_EARLIER,
            last=_EARLIER,
            failed=1,
            median_turns=26,
            median_seconds=345,
        ),
        _version(AgentName.BUILDER, SONNET, 1, 1.0, first=_EARLIER, last=_EARLIER),
        _version(AgentName.REFUTER, SONNET, 1, 0.5, first=_EARLIER, last=_EARLIER),
    ],
    lenses=[
        LensWork(Lens.CODE, Share(1, 4), Findings(3, 0, 1, 4, 0)),
        LensWork(Lens.TESTS, Share(1, 1), Findings(1, 1, 2, 1, 3)),
    ],
    choices=Choices(["acme/shop"], ["claude-fable-5-2", OPUS, SONNET]),
)
_NO_RESULTS = JobResults(0, 0, dict.fromkeys(Measure, NONE), 0, None, None)
NOTHING_COUNTED = Evaluation(
    jobs=_NO_RESULTS,
    before=_NO_RESULTS,
    weeks={},
    checks=ChecksCount(),
    agents=[],
    versions=[],
    lenses=[],
    choices=Choices([], []),
)
