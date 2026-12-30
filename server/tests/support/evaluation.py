"""The evaluation report in memory: what the SQL adapter must also answer."""

from collections import defaultdict
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, fields
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from common_lib.evaluation import (
    FIRST_TIME,
    HELPED,
    USED_UP,
    AgentVersion,
    AgentWork,
    Behind,
    ChecksCount,
    Choices,
    Ending,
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
    AgentRun,
    AnswerChecked,
    BoxUse,
    BusyCalls,
    ChecksOutcome,
    ChecksRun,
    FactoryEvent,
    FindingsSettled,
    Lens,
    ReviewVerdict,
    RunOutcome,
    Stage,
    StageTransition,
    Status,
    Tokens,
    ToolCalls,
    TransitionName,
    TroubleRecorded,
    Verdict,
)
from common_lib.runs import Window

type _Job = Sequence[FactoryEvent]

NAMES = TransitionName


def percentile(values: Iterable[float], fraction: float) -> float:
    """Linear interpolation, as Postgres' `percentile_cont`."""
    ordered = sorted(values)
    place = fraction * (len(ordered) - 1)
    low = int(place)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (place - low)


def median(values: Iterable[float]) -> float:
    return percentile(values, 0.5)


def _of[T](job: _Job, kind: type[T]) -> list[T]:
    return [event for event in job if isinstance(event, kind)]


def _steps(job: _Job) -> list[StageTransition]:
    return sorted(_of(job, StageTransition), key=lambda step: step.seq)


def day_of(at: datetime) -> date:
    return at.astimezone(UTC).date()


def _any_of(values: Iterable[bool]) -> bool | None:
    """Like `bool_or`: not known when there is nothing to look at."""
    known = list(values)
    return any(known) if known else None


@dataclass(frozen=True)
class EndedJob:
    events: _Job
    end: StageTransition

    @property
    def merged(self) -> bool:
        return self.end.name is NAMES.MERGE_DONE

    @property
    def runs(self) -> list[AgentRun]:
        return _of(self.events, AgentRun)


def fits(run: AgentRun, where: EvaluationFilter) -> bool:
    asked = ((run.agent, where.agent), (run.model, where.model), (run.stage, where.stage))
    return all(wanted in (None, has) for has, wanted in asked)


def ended(
    jobs: Iterable[_Job], window: Window, where: EvaluationFilter, *, before: bool = False
) -> list[EndedJob]:
    """By the first ending from the days before the window on; those of the window, or
    those of the days `before` it."""
    asked = window.before if before else window
    narrowed = (where.agent, where.model, where.stage) != (None, None, None)
    found = []
    for events in jobs:
        ends = [
            step
            for step in _steps(events)
            if (step.name is NAMES.MERGE_DONE or step.to_status is Status.REJECTED)
            and window.before.first <= day_of(step.at) <= window.last
        ]
        if not ends or not asked.first <= day_of(ends[0].at) <= asked.last:
            continue
        job = EndedJob(events, ends[0])
        ending = Ending.MERGED if job.merged else Ending.REJECTED
        if (
            where.repository in (None, job.end.job.repository)
            and where.ending in (None, ending)
            and (not narrowed or any(fits(run, where) for run in job.runs))
        ):
            found.append(job)
    return found


def facts(job: EndedJob) -> dict[Measure, bool | None]:
    steps, runs, events = _steps(job.events), job.runs, job.events
    names = {step.name for step in steps}
    told = [run for run in runs if run.tools is not None]
    boxes = [e.box for e in events if isinstance(e, AgentRun | ChecksRun) and e.box is not None]
    builds = sum(step.name is NAMES.BUILD_DONE for step in steps)
    troubles = _of(events, TroubleRecorded)
    first = {
        stage: next((step.name for step in steps if step.from_stage is stage), None)
        for stage in FIRST_TIME
    }

    def went_right(stage: Stage) -> bool | None:
        return None if first[stage] is None else first[stage] is FIRST_TIME[stage]

    not_passed = (ChecksOutcome.FAILED, ChecksOutcome.TIMED_OUT)
    verified = names & {NAMES.VERIFY_PASSED, NAMES.VERIFY_FAILED}
    return {
        Measure.SPEC_FIRST: went_right(Stage.SPEC_APPROVAL),
        Measure.CHECKS_FIRST: went_right(Stage.GATE),
        Measure.REVIEW_FIRST: went_right(Stage.REVIEW),
        Measure.REBUILT: builds > 1 if builds else None,
        Measure.STOPPED: any(step.to_status is Status.NEEDS_HUMAN for step in steps),
        Measure.UNTOUCHED: not names & set(HELPED) if job.merged else None,
        Measure.ESCAPED: NAMES.VERIFY_FAILED in names if job.merged and verified else None,
        Measure.RUN_FAILED: _any_of(run.is_error for run in runs),
        Measure.NO_PROGRESS: _any_of(run.outcome is RunOutcome.NO_PROGRESS for run in told),
        Measure.USED_UP: _any_of(run.outcome in USED_UP for run in runs),
        Measure.ANSWER_REFUSED: _any_of(not a.accepted for a in _of(events, AnswerChecked)),
        Measure.NEEDS_INFO: NAMES.INTAKE_NEEDS_INFO in names,
        Measure.SPEC_RETURNED: (
            NAMES.SPEC_CHANGES_REQUESTED in names if first[Stage.SPEC_APPROVAL] else None
        ),
        Measure.TESTS_DISPUTED: (
            NAMES.BUILD_DISPUTED in names
            if names & {NAMES.BUILD_DONE, NAMES.BUILD_DISPUTED}
            else None
        ),
        Measure.TESTS_WEAK: NAMES.REVIEW_TESTS_WEAK in names if first[Stage.REVIEW] else None,
        Measure.TROUBLE: bool(troubles) if troubles or told else None,
        Measure.INSTALL_FAILED: _any_of(not box.installed for box in boxes),
        Measure.OUT_OF_MEMORY: _any_of(
            box.out_of_memory for box in boxes if box.out_of_memory is not None
        ),
        Measure.JOB_LIMIT: NAMES.LIMIT_REACHED in names,
        Measure.CHECKS_FAILED: _any_of(e.outcome in not_passed for e in _of(events, ChecksRun)),
        Measure.FINDINGS_REFUTED: _any_of(e.refuted > 0 for e in _of(events, FindingsSettled)),
    }


def is_behind(job: EndedJob, behind: Behind | None) -> bool:
    return behind is None or facts(job)[behind.measure] is behind.hit


def _cost(runs: Iterable[AgentRun]) -> Decimal:
    return sum((run.estimated_cost_usd for run in runs), Decimal(0))


def _results(jobs: Collection[EndedJob]) -> JobResults:
    known = [facts(job) for job in jobs]
    ran = [job.runs for job in jobs if job.merged and job.runs]
    lost = [run for job in jobs if not job.merged for run in job.runs]
    builds = [sum(s.name is NAMES.BUILD_DONE for s in _steps(job.events)) for job in jobs]
    return JobResults(
        merged=sum(job.merged for job in jobs),
        rejected=sum(not job.merged for job in jobs),
        shares={
            measure: Share(
                sum(fact[measure] is True for fact in known),
                sum(fact[measure] is not None for fact in known),
            )
            for measure in Measure
        },
        extra_builds=sum(count - 1 for count in builds if count),
        merged_work=MergedWork(
            jobs=len(ran),
            turns=median(sum(run.turns for run in runs) for runs in ran),
            agent_seconds=median(sum(run.duration_ms for run in runs) for runs in ran) / 1000,
            estimated_cost_usd=median(float(_cost(runs)) for runs in ran),
        )
        if ran
        else None,
        rejected_cost_usd=_cost(lost) if lost else None,
    )


def _sum[T: (ToolCalls, BusyCalls, Tokens)](kind: type[T], groups: Sequence[T]) -> T | None:
    if not groups:
        return None
    return kind(**{f.name: sum(getattr(g, f.name) for g in groups) for f in fields(kind)})


def _use(runs: Sequence[AgentRun]) -> RunUse:
    tokens = [run.tokens for run in runs if run.tokens is not None]
    boxes: list[BoxUse] = [run.box for run in runs if run.box and run.box.peak_mb is not None]
    return RunUse(
        counted=sum(run.tools is not None for run in runs),
        tools=_sum(ToolCalls, [run.tools for run in runs if run.tools is not None]),
        busy=_sum(BusyCalls, [run.busy for run in runs if run.busy is not None]),
        tokens_told=len(tokens),
        tokens=_sum(Tokens, tokens),
        boxes_told=len(boxes),
        peak_mb=max((box.peak_mb or 0 for box in boxes), default=None),
        cpu_seconds=sum(box.cpu_ms or 0 for box in boxes) / 1000 if boxes else None,
    )


def _agents(jobs: Collection[EndedJob], where: EvaluationFilter) -> list[AgentWork]:
    work = []
    for agent in AgentName:
        runs = [run for job in jobs for run in job.runs if run.agent is agent and fits(run, where)]
        if not runs:
            continue
        told = [run for run in runs if run.tools is not None]
        answers = [
            answer.accepted
            for job in jobs
            for answer in _of(job.events, AnswerChecked)
            if answer.agent is agent and where.stage in (None, answer.stage)
        ]
        if where.model is not None:
            answers = []
        work.append(
            AgentWork(
                agent=agent,
                runs=len(runs),
                failed=sum(run.is_error for run in runs),
                used_up=sum(run.outcome in USED_UP for run in runs),
                no_progress=Share(
                    sum(run.outcome is RunOutcome.NO_PROGRESS for run in told), len(told)
                ),
                accepted=Share(sum(answers), len(answers)),
                median_turns=median(run.turns for run in runs),
                median_seconds=median(run.duration_ms for run in runs) / 1000,
                estimated_cost_usd=_cost(runs),
                use=_use(runs),
            )
        )
    return work


def _versions(jobs: Collection[EndedJob], where: EvaluationFilter) -> list[AgentVersion]:
    groups: dict[tuple[AgentName, str, str | None], list[AgentRun]] = defaultdict(list)
    for job in jobs:
        for run in job.runs:
            if fits(run, where):
                groups[run.agent, run.model, run.instructions].append(run)
    versions = [
        AgentVersion(
            agent=agent,
            model=model,
            instructions=instructions,
            first=min(day_of(run.at) for run in runs),
            last=max(day_of(run.at) for run in runs),
            runs=len(runs),
            failed=sum(run.is_error for run in runs),
            median_turns=median(run.turns for run in runs),
            median_seconds=median(run.duration_ms for run in runs) / 1000,
            median_cost_usd=median(float(run.estimated_cost_usd) for run in runs),
        )
        for (agent, model, instructions), runs in groups.items()
    ]
    # `~` stands after every hex digit, as null stands last in Postgres.
    versions.sort(key=lambda v: (v.agent, v.model, v.instructions or "~"))
    return sorted(versions, key=lambda version: version.last, reverse=True)


def _lenses(events: Sequence[FactoryEvent]) -> list[LensWork]:
    work = []
    for lens in Lens:
        verdicts = [e for e in _of(events, ReviewVerdict) if e.lens is lens]
        settled = [e for e in _of(events, FindingsSettled) if e.lens is lens]
        findings = Findings(
            reviews=len(settled),
            blockers=sum(e.blockers for e in settled),
            majors=sum(e.majors for e in settled),
            minors=sum(e.minors for e in settled),
            refuted=sum(e.refuted for e in settled),
        )
        if verdicts or settled:
            asked = Share(sum(e.verdict is Verdict.CHANGES for e in verdicts), len(verdicts))
            work.append(LensWork(lens, asked, findings if settled else None))
    return work


def _checks(events: Sequence[FactoryEvent]) -> ChecksCount:
    outcomes = [event.outcome for event in _of(events, ChecksRun)]
    counts: dict[str, Any] = {str(o): outcomes.count(o) for o in ChecksOutcome}
    return ChecksCount(**counts)


def evaluate(jobs: Sequence[_Job], window: Window, where: EvaluationFilter) -> Evaluation:
    now = ended(jobs, window, where)
    everything = ended(jobs, window, EvaluationFilter())
    events = [event for job in now for event in job.events]
    weeks: dict[date, list[EndedJob]] = defaultdict(list)
    for job in now:
        day = day_of(job.end.at)
        weeks[day - timedelta(days=day.weekday())].append(job)
    return Evaluation(
        jobs=_results(now),
        before=_results(ended(jobs, window, where, before=True)),
        weeks={monday: _results(weeks[monday]) for monday in sorted(weeks)},
        checks=_checks(events),
        agents=_agents(now, where),
        versions=_versions(now, where),
        lenses=_lenses(events),
        choices=Choices(
            sorted({job.end.job.repository for job in everything}),
            sorted({run.model for job in everything for run in job.runs}),
        ),
    )
